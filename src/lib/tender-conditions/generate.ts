import Anthropic from '@anthropic-ai/sdk'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { runUnscoped } from '@/lib/db/unscoped'
import { arceFetch } from '@/lib/scraper/arce-http'
import { extractDocumentText, pdfPages } from '@/lib/pliego/document-text'
import { tenderItemsFromJson } from '@/lib/opportunities/resolve-items'
import { extractDocumentLinks, sourceHash, type TenderDocument } from './documents'
import { buildConditionsMessage, CONDITIONS_SYSTEM, CONDITIONS_TOOL_NAME, type SourceDocument } from './prompt'
import { SCHEMA_VERSION, TOOL_INPUT_SCHEMA, type TenderConditionsData } from './schema'
import { normalizeConditionsInput } from './normalize'
import type { StoredConditions } from './stored'
import { verifyCitations, type VerificationCount } from './verify'

// One structured extraction of a call's objective conditions (global, shared by
// every company): read the documents listed on the cached ARCE detail page,
// extract their text (PDF / Word / ODT / RTF / ZIP via lib/pliego), ask the
// model through a forced tool call, validate with zod, verify every citation
// against the extracted text, and save it in tender_conditions.

const MODEL = 'claude-sonnet-4-6'
const MAX_DOCUMENTS = 8
const USER_AGENT = 'Mozilla/5.0 (compatible; Cribal/1.0)'
const DOCUMENT_PACE_MS = 500

export type GenerationOutcome = 'READY' | 'NO_DOCUMENTS' | 'FAILED' | 'UNCHANGED'

/** One generation run: its outcome and the tokens it spent (every model call, also failed ones). */
export interface GenerationResult {
  outcome: GenerationOutcome
  inputTokens: number
  outputTokens: number
}

/**
 * Tokens already spent on this extraction by earlier attempts (retries of a
 * PENDING / FAILED row add up; a new cycle after READY / NO_DOCUMENTS starts
 * from zero). Pure.
 */
export function carriedTokens(
  previous: { status: string; inputTokens: number | null; outputTokens: number | null } | null
): { inputTokens: number; outputTokens: number } {
  const retrying = previous !== null && (previous.status === 'FAILED' || previous.status === 'PENDING' || previous.status === 'RUNNING')
  return retrying
    ? { inputTokens: previous.inputTokens ?? 0, outputTokens: previous.outputTokens ?? 0 }
    : { inputTokens: 0, outputTokens: 0 }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Reading one listed document: its text, unreadable (no text in it), or a download error. */
export type DocumentRead =
  | { kind: 'ok'; doc: SourceDocument }
  | { kind: 'unreadable'; name: string; reason: string }
  | { kind: 'network'; name: string; error: string }

/**
 * A download error as text, with the real cause: undici's "fetch failed"
 * hides it in err.cause ("fetch failed (UND_ERR_CONNECT_TIMEOUT: Connect
 * Timeout Error)"). Pure.
 */
export function networkErrorText(error: unknown): string {
  if (!(error instanceof Error)) return String(error)
  const cause = (error as Error & { cause?: unknown }).cause
  if (cause && typeof cause === 'object') {
    const code = 'code' in cause && typeof cause.code === 'string' ? cause.code : null
    const message = 'message' in cause && typeof cause.message === 'string' ? cause.message : null
    const detail = [code, message].filter(Boolean).join(': ')
    if (detail) return `${error.message} (${detail})`
  }
  return error.message
}

/** Download a document and extract its text (and PDF pages). */
async function readDocument(doc: TenderDocument): Promise<DocumentRead> {
  let buffer: Buffer
  try {
    await delay(DOCUMENT_PACE_MS)
    const response = await arceFetch(doc.url, { headers: { 'User-Agent': USER_AGENT }, cache: 'no-store' })
    if (!response.ok) return { kind: 'network', name: doc.name, error: `HTTP ${response.status}` }
    buffer = Buffer.from(await response.arrayBuffer())
  } catch (error) {
    return { kind: 'network', name: doc.name, error: networkErrorText(error) }
  }
  try {
    const extracted = await extractDocumentText(buffer, doc.url)
    if (extracted.text === null) return { kind: 'unreadable', name: doc.name, reason: extracted.reason }
    return { kind: 'ok', doc: { ...doc, text: extracted.text, pages: await pdfPages(buffer) } }
  } catch (error) {
    return { kind: 'unreadable', name: doc.name, reason: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * What the reads allow (pure): NO_DOCUMENTS only when the page lists no
 * document or every one downloaded fine and none has text; any download error
 * is a failure to retry (a blocked IP is not "no pliego"), with its cause.
 */
export function classifyDocumentReads(
  listed: number,
  reads: readonly DocumentRead[]
): { kind: 'ok'; docs: SourceDocument[] } | { kind: 'no-documents'; reason: string } | { kind: 'network'; error: string } {
  if (listed === 0) return { kind: 'no-documents', reason: 'la página del llamado no lista documentos' }
  const failed = reads.filter((r): r is Extract<DocumentRead, { kind: 'network' }> => r.kind === 'network')
  if (failed.length > 0) {
    return {
      kind: 'network',
      error: `No se pudieron descargar ${failed.length} de ${listed} documento(s): ${failed
        .map((f) => `${f.name}: ${f.error}`)
        .join('; ')}`,
    }
  }
  const docs = reads.flatMap((r) => (r.kind === 'ok' ? [r.doc] : []))
  if (docs.length === 0) {
    return {
      kind: 'no-documents',
      reason: `ningún documento tiene texto legible (${reads.map((r) => (r.kind === 'unreadable' ? `${r.name}: ${r.reason}` : r.kind)).join('; ')})`,
    }
  }
  return { kind: 'ok', docs }
}

/**
 * The call's documents: the links of its cached detail page, plus the pliego
 * URL some company's opportunity already has (older detail pages, or a link
 * the page markup hides). Company-independent public data.
 */
export async function listTenderDocuments(tenderId: string, detailHtml: string | null): Promise<TenderDocument[]> {
  const links = extractDocumentLinks(detailHtml)
  const known = await runUnscoped('pliego URL of a public tender, for its shared conditions', () =>
    prisma.opportunity.findFirst({
      where: { OR: [{ externalId: tenderId }, { opportunityId: tenderId }], pliegoUrl: { not: null } },
      select: { pliegoUrl: true },
    })
  )
  if (known?.pliegoUrl && !links.some((l) => l.url === known.pliegoUrl)) {
    const name = known.pliegoUrl.split(/[?#]/)[0].split('/').pop() || 'pliego'
    links.unshift({ name: decodeURIComponent(name), url: known.pliegoUrl })
  }
  return links.slice(0, MAX_DOCUMENTS)
}

/** Download and read every document (paced). */
export async function readTenderDocuments(docs: readonly TenderDocument[]): Promise<DocumentRead[]> {
  const out: DocumentRead[] = []
  for (const doc of docs) out.push(await readDocument(doc))
  return out
}

/** An extraction that produced nothing usable; carries the tokens it spent. */
export class ExtractionError extends Error {
  constructor(
    message: string,
    readonly inputTokens: number,
    readonly outputTokens: number,
    readonly warnings: string[]
  ) {
    super(message)
    this.name = 'ExtractionError'
  }
}

export interface Extraction {
  data: TenderConditionsData
  inputTokens: number
  outputTokens: number
  /** What normalisation fixed or dropped (kept with the row, prefixed "warnings:"). */
  warnings: string[]
}

/** The part of the Anthropic client used here (a fake in tests). */
export interface ConditionsClient {
  messages: { create(params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message> }
}

const TOOLS: Anthropic.Tool[] = [
  {
    name: CONDITIONS_TOOL_NAME,
    description: 'Registra las condiciones objetivas del llamado, con citas literales de sus documentos.',
    input_schema: TOOL_INPUT_SCHEMA as unknown as Anthropic.Tool.InputSchema,
  },
]

/**
 * Ask the model (forced tool call), normalise its answer and validate it. When
 * nothing usable comes back, ONE repair turn sends the errors back and asks to
 * fix only that. Tokens of every call are counted, also of failed ones.
 */
export async function extractConditions(
  call: { title: string; organismo: string | null; items: Parameters<typeof buildConditionsMessage>[0]['items'] },
  docs: readonly SourceDocument[],
  client: ConditionsClient = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
): Promise<Extraction> {
  let inputTokens = 0
  let outputTokens = 0
  const ask = async (messages: Anthropic.MessageParam[]) => {
    const response = await client.messages.create({
      model: MODEL,
      max_tokens: 8000,
      system: CONDITIONS_SYSTEM,
      tools: TOOLS,
      tool_choice: { type: 'tool', name: CONDITIONS_TOOL_NAME },
      messages,
    })
    inputTokens += response.usage.input_tokens
    outputTokens += response.usage.output_tokens
    const block = response.content.find((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use')
    return { response, block }
  }
  const fail = (message: string, warnings: string[]) => new ExtractionError(message, inputTokens, outputTokens, warnings)

  const first: Anthropic.MessageParam = { role: 'user', content: buildConditionsMessage(call, docs) }
  let attempt: Awaited<ReturnType<typeof ask>>
  try {
    attempt = await ask([first])
  } catch (error) {
    throw fail(error instanceof Error ? error.message : String(error), [])
  }
  if (!attempt.block) throw fail('El modelo no devolvió la herramienta de condiciones', [])
  const firstTry = normalizeConditionsInput(attempt.block.input)
  if (firstTry.ok) return { data: firstTry.data, inputTokens, outputTokens, warnings: firstTry.warnings }

  // One repair turn: the same conversation, the errors as the tool result.
  let repair: Awaited<ReturnType<typeof ask>>
  try {
    repair = await ask([
      first,
      { role: 'assistant', content: attempt.response.content },
      {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: attempt.block.id,
            is_error: true,
            content: `La respuesta no es válida: ${firstTry.error}. Corregí SOLO eso y volvé a llamar a ${CONDITIONS_TOOL_NAME} con todos los datos (las listas como arrays JSON, los campos sin dato en null, las citas de hasta 300 caracteres).`,
          },
        ],
      },
    ])
  } catch (error) {
    throw fail(`Respuesta inválida: ${firstTry.error}; la reparación falló: ${error instanceof Error ? error.message : String(error)}`, firstTry.warnings)
  }
  const second = repair.block ? normalizeConditionsInput(repair.block.input) : null
  if (second?.ok) {
    return { data: second.data, inputTokens, outputTokens, warnings: [`reparada tras: ${firstTry.error}`, ...second.warnings] }
  }
  throw fail(`Respuesta inválida (también tras reparar): ${second ? second.error : 'sin herramienta'}`, [
    ...firstTry.warnings,
    ...(second?.warnings ?? []),
  ])
}

/** The text kept in `error` for a READY row with warnings (null when none). */
export function warningsText(warnings: readonly string[]): string | null {
  return warnings.length ? `warnings: ${warnings.join(' | ')}`.slice(0, 2000) : null
}

/** Provenance + verification, as stored (pure). */
export function storedConditions(
  data: TenderConditionsData,
  docs: readonly SourceDocument[]
): { stored: StoredConditions; verification: VerificationCount } {
  const verification = verifyCitations(data, new Map(docs.map((d) => [d.name, d.text])))
  return {
    stored: { ...data, documents: docs.map((d) => ({ name: d.name, url: d.url })), verification },
    verification,
  }
}

/**
 * Generate (or regenerate) the conditions of one call. Skips the model when a
 * READY row has the same sourceHash and schema version (unless `force`).
 * Never throws: the outcome is saved in the row (FAILED with the error).
 */
export async function generateTenderConditions(tenderId: string, opts: { force?: boolean } = {}): Promise<GenerationResult> {
  const spent = { inputTokens: 0, outputTokens: 0 }
  const result = (outcome: GenerationOutcome): GenerationResult => ({ outcome, ...spent })
  const tender = await prisma.globalTender.findUnique({
    where: { tenderId },
    select: { tenderId: true, title: true, detailHtml: true, tenderItems: true, rssContent: true },
  })
  if (!tender) return result('FAILED')
  const previous = await prisma.tenderConditions.findUnique({ where: { globalTenderId: tenderId } })
  const carried = carriedTokens(previous)
  await prisma.tenderConditions.upsert({
    where: { globalTenderId: tenderId },
    create: { globalTenderId: tenderId, status: 'RUNNING', schemaVersion: SCHEMA_VERSION, attempts: 1 },
    update: { status: 'RUNNING', attempts: { increment: 1 }, error: null },
  })
  try {
    const links = await listTenderDocuments(tenderId, tender.detailHtml)
    const reads = classifyDocumentReads(links.length, await readTenderDocuments(links))
    // A download error is a failure (retried with backoff), never "no pliego".
    if (reads.kind === 'network') throw new Error(reads.error)
    if (reads.kind === 'no-documents') {
      console.log(`[CRIBAL][CONDICIONES] ${tenderId}: sin pliego legible — ${reads.reason}`)
      await prisma.tenderConditions.update({
        where: { globalTenderId: tenderId },
        data: {
          status: 'NO_DOCUMENTS',
          sourceHash: sourceHash([]),
          schemaVersion: SCHEMA_VERSION,
          generatedAt: new Date(),
          error: reads.reason.slice(0, 2000),
        },
      })
      return result('NO_DOCUMENTS')
    }
    const docs = reads.docs
    const hash = sourceHash(docs)
    if (
      !opts.force &&
      previous?.status === 'READY' &&
      previous.sourceHash === hash &&
      previous.schemaVersion === SCHEMA_VERSION
    ) {
      await prisma.tenderConditions.update({ where: { globalTenderId: tenderId }, data: { status: 'READY' } })
      return result('UNCHANGED')
    }
    if (previous?.status === 'READY') {
      // No history in the database: the replaced version goes to the log.
      console.log(
        `[CRIBAL][CONDICIONES] ${tenderId}: versión anterior reemplazada (hash ${previous.sourceHash ?? '—'}): ${JSON.stringify(
          { summaryMd: previous.summaryMd, data: previous.data }
        ).slice(0, 4000)}`
      )
    }
    const extraction = await extractConditions(
      { title: tender.title ?? tenderId, organismo: null, items: tenderItemsFromJson(tender.tenderItems) },
      docs
    ).catch((error: unknown) => {
      if (error instanceof ExtractionError) {
        spent.inputTokens = error.inputTokens
        spent.outputTokens = error.outputTokens
      }
      throw error
    })
    const { data, warnings } = extraction
    spent.inputTokens = extraction.inputTokens
    spent.outputTokens = extraction.outputTokens
    const inputTokens = carried.inputTokens + spent.inputTokens
    const outputTokens = carried.outputTokens + spent.outputTokens
    const { stored, verification } = storedConditions(data, docs)
    await prisma.tenderConditions.update({
      where: { globalTenderId: tenderId },
      data: {
        status: 'READY',
        schemaVersion: SCHEMA_VERSION,
        sourceHash: hash,
        summaryMd: data.summaryMd,
        data: stored as unknown as Prisma.InputJsonValue,
        inputTokens,
        outputTokens,
        generatedAt: new Date(),
        error: warningsText(warnings),
      },
    })
    console.log(
      `[CRIBAL][CONDICIONES] ${tenderId}: listo (${docs.length} documento(s), ${verification.verified}/${verification.total} citas verificadas, ${inputTokens}+${outputTokens} tokens)`
    )
    if (warnings.length) console.warn(`[CRIBAL][CONDICIONES] ${tenderId}: ${warnings.length} aviso(s): ${warnings.join(' | ')}`)
    return result('READY')
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const tokens = spent.inputTokens + spent.outputTokens > 0 ? ` (${spent.inputTokens}+${spent.outputTokens} tokens gastados)` : ''
    console.error(`[CRIBAL][CONDICIONES] ${tenderId}: falló — ${message}${tokens}`)
    await prisma.tenderConditions
      .update({
        where: { globalTenderId: tenderId },
        data: {
          status: 'FAILED',
          error: message.slice(0, 2000),
          // Failed attempts count too: the next retry adds onto these.
          ...(spent.inputTokens + spent.outputTokens > 0
            ? {
                inputTokens: carried.inputTokens + spent.inputTokens,
                outputTokens: carried.outputTokens + spent.outputTokens,
              }
            : {}),
        },
      })
      .catch(() => undefined)
    return result('FAILED')
  }
}
