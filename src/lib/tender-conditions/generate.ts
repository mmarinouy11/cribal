import Anthropic from '@anthropic-ai/sdk'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { runUnscoped } from '@/lib/db/unscoped'
import { arceFetch } from '@/lib/scraper/arce-http'
import { extractDocumentText, pdfPages } from '@/lib/pliego/document-text'
import { tenderItemsFromJson } from '@/lib/opportunities/resolve-items'
import { extractDocumentLinks, sourceHash, type TenderDocument } from './documents'
import {
  buildConditionsMessage,
  CONDITIONS_INSTRUCTION,
  CONDITIONS_SYSTEM,
  CONDITIONS_TOOL_NAME,
  REQUIREMENTS_INSTRUCTION,
  REQUIREMENTS_TOOL_NAME,
  type SourceDocument,
} from './prompt'
import { REQUIREMENTS_TOOL_SCHEMA, SCHEMA_VERSION, TOOL_INPUT_SCHEMA, type TenderConditionsData } from './schema'
import {
  normalizeMainInput,
  normalizeRequirementsInput,
  requirementsExpected,
  type RequirementsResult,
} from './normalize'
import type { StoredConditions } from './stored'
import { verifyCitations, type VerificationCount } from './verify'
import { verifyValues } from './value-check'
import { documentKind, openingFromRecord } from './document-kind'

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

/**
 * Tokens of model calls. inputTokens is every input token processed
 * (uncached + cache writes + cache reads); the cache parts are also given
 * on their own, since they are billed differently.
 */
export interface TokenUsage {
  inputTokens: number
  outputTokens: number
  cacheWriteTokens: number
  cacheReadTokens: number
}

export const NO_TOKENS: TokenUsage = { inputTokens: 0, outputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0 }

/**
 * THE token figure of a run, used by both the generation log ("listo (…)")
 * and the backfill ("→ READY (…)"), so they always match. Pure.
 */
export function tokensText(u: TokenUsage): string {
  const cache = u.cacheWriteTokens + u.cacheReadTokens > 0 ? `; caché: ${u.cacheWriteTokens} escritos, ${u.cacheReadTokens} leídos` : ''
  return `${u.inputTokens}+${u.outputTokens} tokens${cache}`
}

/** One generation run: its outcome and the tokens of THIS run (every model call, also failed ones). */
export interface GenerationResult extends TokenUsage {
  outcome: GenerationOutcome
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
    return {
      kind: 'ok',
      doc: { ...doc, text: extracted.text, pages: await pdfPages(buffer), kind: documentKind(doc.name, extracted.text) },
    }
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
    readonly usage: TokenUsage,
    readonly warnings: string[]
  ) {
    super(message)
    this.name = 'ExtractionError'
  }
}

export interface Extraction {
  data: TenderConditionsData
  usage: TokenUsage
  /** What normalisation fixed or dropped (kept with the row, prefixed "warnings:"). */
  warnings: string[]
}

/** The part of the Anthropic client used here (a fake in tests). */
export interface ConditionsClient {
  messages: { create(params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message> }
}

// Both tools in every call, in this order: the tools + system cache (with the
// documents) then survives the tool_choice change between the two calls.
const TOOLS: Anthropic.Tool[] = [
  {
    name: CONDITIONS_TOOL_NAME,
    description: 'Registra el resumen, cómo cotizar, las fechas clave y los criterios de evaluación, con citas literales.',
    input_schema: TOOL_INPUT_SCHEMA as unknown as Anthropic.Tool.InputSchema,
  },
  {
    name: REQUIREMENTS_TOOL_NAME,
    description: 'Registra la lista de requisitos para presentar oferta, cada uno con su cita literal.',
    input_schema: REQUIREMENTS_TOOL_SCHEMA as unknown as Anthropic.Tool.InputSchema,
  },
]

function words(docs: readonly SourceDocument[]): number {
  return docs.reduce((n, d) => n + (d.text.match(/\S+/g)?.length ?? 0), 0)
}

/**
 * Two forced tool calls over the same cached context (call + documents in the
 * system prompt): first summary / quoting / dates / criteria, then the
 * requirements alone — a minimal schema the model does not serialise as text.
 * Each call gets ONE repair turn with its errors. An empty requirement list
 * that should not be empty is repaired too; if it stays empty the extraction
 * is READY with requirementsMissing and a warning, never a silent []. Tokens
 * of every call are counted (cache writes and reads included).
 */
export async function extractConditions(
  call: { title: string; organismo: string | null; items: Parameters<typeof buildConditionsMessage>[0]['items'] },
  docs: readonly SourceDocument[],
  client: ConditionsClient = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
): Promise<Extraction> {
  const usage: TokenUsage = { ...NO_TOKENS }
  const system: Anthropic.TextBlockParam[] = [
    { type: 'text', text: CONDITIONS_SYSTEM },
    { type: 'text', text: buildConditionsMessage(call, docs), cache_control: { type: 'ephemeral' } },
  ]
  const ask = async (tool: string, messages: Anthropic.MessageParam[]) => {
    const response = await client.messages.create({
      model: MODEL,
      max_tokens: 8000,
      system,
      tools: TOOLS,
      tool_choice: { type: 'tool', name: tool },
      messages,
    })
    const u = response.usage
    const write = u.cache_creation_input_tokens ?? 0
    const read = u.cache_read_input_tokens ?? 0
    usage.inputTokens += u.input_tokens + write + read
    usage.outputTokens += u.output_tokens
    usage.cacheWriteTokens += write
    usage.cacheReadTokens += read
    const block = response.content.find((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use' && b.name === tool)
    return { response, block }
  }
  const repairTurn = (
    first: Anthropic.MessageParam,
    attempt: Awaited<ReturnType<typeof ask>>,
    block: Anthropic.ToolUseBlock,
    problem: string
  ): Anthropic.MessageParam[] => [
    first,
    { role: 'assistant', content: attempt.response.content },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: block.id, is_error: true, content: problem }] },
  ]
  const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))
  const warnings: string[] = []
  const fail = (message: string) => new ExtractionError(message, { ...usage }, warnings)

  // 1. Summary, quoting, dates, criteria.
  const mainTurn: Anthropic.MessageParam = { role: 'user', content: CONDITIONS_INSTRUCTION }
  let main: ReturnType<typeof normalizeMainInput>
  try {
    const attempt = await ask(CONDITIONS_TOOL_NAME, [mainTurn])
    if (!attempt.block) throw new Error('El modelo no devolvió la herramienta de condiciones')
    main = normalizeMainInput(attempt.block.input)
    if (!main.ok) {
      const repaired = await ask(
        CONDITIONS_TOOL_NAME,
        repairTurn(
          mainTurn,
          attempt,
          attempt.block,
          `La respuesta no es válida: ${main.error}. Corregí SOLO eso y volvé a llamar a ${CONDITIONS_TOOL_NAME} con todos los datos (los campos sin dato en null, las citas de hasta 300 caracteres).`
        )
      )
      const second = repaired.block ? normalizeMainInput(repaired.block.input) : null
      if (!second?.ok) {
        warnings.push(...main.warnings, ...(second?.warnings ?? []))
        throw new Error(`Respuesta inválida (también tras reparar): ${second ? second.error : 'sin herramienta'}`)
      }
      warnings.push(`reparada tras: ${main.error}`)
      main = second
    }
  } catch (error) {
    throw fail(errorText(error))
  }
  warnings.push(...main.warnings)

  // 2. Requirements, on their own.
  const reqTurn: Anthropic.MessageParam = { role: 'user', content: REQUIREMENTS_INSTRUCTION }
  const expected = requirementsExpected(
    [main.data.overview, ...main.data.particulars.map((p) => `${p.title} ${p.detail}`)].join(' '),
    words(docs)
  )
  let requirements: RequirementsResult['requirements'] = []
  let requirementsMissing = false
  try {
    const attempt = await ask(REQUIREMENTS_TOOL_NAME, [reqTurn])
    let reqs = attempt.block ? normalizeRequirementsInput(attempt.block.input) : null
    if (reqs?.rawSample) console.warn(`[CRIBAL][CONDICIONES] requirements no llegó como array; valor crudo: ${reqs.rawSample}`)
    const needsRepair = !reqs || reqs.unusable || (reqs.requirements.length === 0 && expected)
    if (needsRepair && attempt.block) {
      const problem = !reqs || reqs.unusable
        ? '"requirements" no llegó como un array JSON.'
        : 'La lista de requisitos llegó vacía, pero los documentos piden requisitos.'
      const repaired = await ask(
        REQUIREMENTS_TOOL_NAME,
        repairTurn(
          reqTurn,
          attempt,
          attempt.block,
          `${problem} Volvé a llamar a ${REQUIREMENTS_TOOL_NAME} con "requirements" como array JSON de objetos (no texto), uno por requisito, con su cita literal.`
        )
      )
      const second = repaired.block ? normalizeRequirementsInput(repaired.block.input) : null
      if (second?.rawSample) console.warn(`[CRIBAL][CONDICIONES] requirements (reparación) no llegó como array; valor crudo: ${second.rawSample}`)
      if (second && second.requirements.length > 0) {
        warnings.push(`requisitos reparados tras: ${problem}`)
        reqs = second
      } else if (reqs) {
        warnings.push(...(second?.warnings ?? []))
      }
    }
    if (reqs) {
      warnings.push(...reqs.warnings)
      requirements = reqs.requirements
    }
    requirementsMissing = requirements.length === 0 && (expected || !reqs || reqs.unusable)
  } catch (error) {
    // The rest is good: keep it, and say the requirements are missing.
    warnings.push(`requisitos: ${errorText(error)}`)
    requirementsMissing = true
  }
  if (requirementsMissing) warnings.push('requisitos no extraídos')

  const data: TenderConditionsData = { ...main.data, requirements, ...(requirementsMissing ? { requirementsMissing: true } : {}) }
  return { data, usage, warnings }
}

/** The text kept in `error` for a READY row with warnings (null when none). */
export function warningsText(warnings: readonly string[]): string | null {
  return warnings.length ? `warnings: ${warnings.join(' | ')}`.slice(0, 2000) : null
}

/**
 * The log line of a READY version being replaced: hash, size and how many
 * requirements it had — not its content. Pure.
 */
export function replacedVersionLine(previous: { sourceHash: string | null; schemaVersion: number; data: unknown }): string {
  const size = previous.data === null || previous.data === undefined ? 0 : JSON.stringify(previous.data).length
  const requirements =
    typeof previous.data === 'object' && previous.data !== null && Array.isArray((previous.data as { requirements?: unknown }).requirements)
      ? (previous.data as { requirements: unknown[] }).requirements.length
      : 0
  return `versión anterior reemplazada (hash ${previous.sourceHash?.slice(0, 12) ?? '—'}, esquema v${previous.schemaVersion}, ${size} bytes, ${requirements} requisito(s))`
}

/** Provenance + verification, as stored (pure). */
export function storedConditions(
  data: TenderConditionsData,
  docs: readonly SourceDocument[]
): { stored: StoredConditions; verification: VerificationCount & { valueMismatches: number } } {
  const verification = {
    ...verifyCitations(data, new Map(docs.map((d) => [d.name, d.text]))),
    valueMismatches: verifyValues(data),
  }
  const acta = docs.find((d) => d.kind === 'ACTA_APERTURA')
  return {
    stored: {
      ...data,
      documents: docs.map((d) => ({ name: d.name, url: d.url, ...(d.kind ? { kind: d.kind } : {}) })),
      verification,
      ...(acta ? { openingHeld: openingFromRecord(acta) } : {}),
    },
    verification,
  }
}

/**
 * Generate (or regenerate) the conditions of one call. Skips the model when a
 * READY row has the same sourceHash and schema version (unless `force`).
 * Never throws: the outcome is saved in the row (FAILED with the error).
 */
export async function generateTenderConditions(tenderId: string, opts: { force?: boolean } = {}): Promise<GenerationResult> {
  let spent: TokenUsage = { ...NO_TOKENS }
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
    if (previous?.status === 'READY') console.log(`[CRIBAL][CONDICIONES] ${tenderId}: ${replacedVersionLine(previous)}`)
    const extraction = await extractConditions(
      { title: tender.title ?? tenderId, organismo: null, items: tenderItemsFromJson(tender.tenderItems) },
      docs
    ).catch((error: unknown) => {
      if (error instanceof ExtractionError) spent = error.usage
      throw error
    })
    const { data, warnings } = extraction
    spent = extraction.usage
    // The row keeps what the whole cycle cost (earlier failed attempts too).
    const inputTokens = carried.inputTokens + spent.inputTokens
    const outputTokens = carried.outputTokens + spent.outputTokens
    const { stored, verification } = storedConditions(data, docs)
    await prisma.tenderConditions.update({
      where: { globalTenderId: tenderId },
      data: {
        status: 'READY',
        schemaVersion: SCHEMA_VERSION,
        sourceHash: hash,
        summaryMd: data.overview ?? data.summaryMd ?? null,
        data: stored as unknown as Prisma.InputJsonValue,
        inputTokens,
        outputTokens,
        generatedAt: new Date(),
        error: warningsText(warnings),
      },
    })
    console.log(
      `[CRIBAL][CONDICIONES] ${tenderId}: listo (${docs.length} documento(s), ${verification.verified}/${verification.total} citas verificadas, ${verification.valueMismatches} valor(es) fuera de su cita, ${tokensText(spent)}${
        carried.inputTokens + carried.outputTokens > 0 ? `; con intentos anteriores: ${inputTokens}+${outputTokens}` : ''
      })`
    )
    if (stored.openingHeld) {
      const o = stored.openingHeld
      console.log(
        `[CRIBAL][CONDICIONES] ${tenderId}: el llamado ya tuvo apertura (${o.citation.document}; fecha ${o.date ?? '—'}, ${
          o.offersCount ?? '?'
        } oferta(s))`
      )
    }
    if (warnings.length) console.warn(`[CRIBAL][CONDICIONES] ${tenderId}: ${warnings.length} aviso(s): ${warnings.join(' | ')}`)
    return result('READY')
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const tokens = spent.inputTokens + spent.outputTokens > 0 ? ` (${tokensText(spent)} gastados)` : ''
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
