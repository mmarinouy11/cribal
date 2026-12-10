import Anthropic from '@anthropic-ai/sdk'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { runUnscoped } from '@/lib/db/unscoped'
import { arceFetch } from '@/lib/scraper/arce-http'
import { extractDocumentText, pdfPages } from '@/lib/pliego/document-text'
import { tenderItemsFromJson } from '@/lib/opportunities/resolve-items'
import { extractDocumentLinks, sourceHash, type TenderDocument } from './documents'
import { buildConditionsMessage, CONDITIONS_SYSTEM, CONDITIONS_TOOL_NAME, type SourceDocument } from './prompt'
import { conditionsSchema, SCHEMA_VERSION, TOOL_INPUT_SCHEMA, type TenderConditionsData } from './schema'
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

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Download a document and extract its text (and PDF pages); null when unreadable. */
async function readDocument(doc: TenderDocument): Promise<SourceDocument | null> {
  try {
    await delay(DOCUMENT_PACE_MS)
    const response = await arceFetch(doc.url, { headers: { 'User-Agent': USER_AGENT }, cache: 'no-store' })
    if (!response.ok) return null
    const buffer = Buffer.from(await response.arrayBuffer())
    const extracted = await extractDocumentText(buffer, doc.url)
    if (extracted.text === null) return null
    return { ...doc, text: extracted.text, pages: await pdfPages(buffer) }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.warn(`[CRIBAL][CONDICIONES] No se pudo leer ${doc.url}: ${message}`)
    return null
  }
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

/** Download and read every document (paced); the unreadable ones are left out. */
export async function readTenderDocuments(docs: readonly TenderDocument[]): Promise<SourceDocument[]> {
  const out: SourceDocument[] = []
  for (const doc of docs) {
    const read = await readDocument(doc)
    if (read) out.push(read)
  }
  return out
}

/** Ask the model (forced tool call) and validate the answer; throws on an invalid answer. */
export async function extractConditions(
  call: { title: string; organismo: string | null; items: Parameters<typeof buildConditionsMessage>[0]['items'] },
  docs: readonly SourceDocument[]
): Promise<{ data: TenderConditionsData; inputTokens: number; outputTokens: number }> {
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
  const response = await client.messages.create({
    model: MODEL,
    max_tokens: 8000,
    system: CONDITIONS_SYSTEM,
    tools: [
      {
        name: CONDITIONS_TOOL_NAME,
        description: 'Registra las condiciones objetivas del llamado, con citas literales de sus documentos.',
        input_schema: TOOL_INPUT_SCHEMA as unknown as Anthropic.Tool.InputSchema,
      },
    ],
    tool_choice: { type: 'tool', name: CONDITIONS_TOOL_NAME },
    messages: [{ role: 'user', content: buildConditionsMessage(call, docs) }],
  })
  const block = response.content.find((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use')
  if (!block) throw new Error('El modelo no devolvió la herramienta de condiciones')
  const parsed = conditionsSchema.safeParse(block.input)
  if (!parsed.success) throw new Error(`Respuesta inválida: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`)
  return { data: parsed.data, inputTokens: response.usage.input_tokens, outputTokens: response.usage.output_tokens }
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
export async function generateTenderConditions(tenderId: string, opts: { force?: boolean } = {}): Promise<GenerationOutcome> {
  const tender = await prisma.globalTender.findUnique({
    where: { tenderId },
    select: { tenderId: true, title: true, detailHtml: true, tenderItems: true, rssContent: true },
  })
  if (!tender) return 'FAILED'
  const previous = await prisma.tenderConditions.findUnique({ where: { globalTenderId: tenderId } })
  await prisma.tenderConditions.upsert({
    where: { globalTenderId: tenderId },
    create: { globalTenderId: tenderId, status: 'RUNNING', schemaVersion: SCHEMA_VERSION, attempts: 1 },
    update: { status: 'RUNNING', attempts: { increment: 1 }, error: null },
  })
  try {
    const links = await listTenderDocuments(tenderId, tender.detailHtml)
    const docs = await readTenderDocuments(links)
    const hash = sourceHash(docs)
    if (docs.length === 0) {
      await prisma.tenderConditions.update({
        where: { globalTenderId: tenderId },
        data: { status: 'NO_DOCUMENTS', sourceHash: hash, schemaVersion: SCHEMA_VERSION, generatedAt: new Date() },
      })
      return 'NO_DOCUMENTS'
    }
    if (
      !opts.force &&
      previous?.status === 'READY' &&
      previous.sourceHash === hash &&
      previous.schemaVersion === SCHEMA_VERSION
    ) {
      await prisma.tenderConditions.update({ where: { globalTenderId: tenderId }, data: { status: 'READY' } })
      return 'UNCHANGED'
    }
    if (previous?.status === 'READY') {
      // No history in the database: the replaced version goes to the log.
      console.log(
        `[CRIBAL][CONDICIONES] ${tenderId}: versión anterior reemplazada (hash ${previous.sourceHash ?? '—'}): ${JSON.stringify(
          { summaryMd: previous.summaryMd, data: previous.data }
        ).slice(0, 4000)}`
      )
    }
    const { data, inputTokens, outputTokens } = await extractConditions(
      { title: tender.title ?? tenderId, organismo: null, items: tenderItemsFromJson(tender.tenderItems) },
      docs
    )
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
        error: null,
      },
    })
    console.log(
      `[CRIBAL][CONDICIONES] ${tenderId}: listo (${docs.length} documento(s), ${verification.verified}/${verification.total} citas verificadas, ${inputTokens}+${outputTokens} tokens)`
    )
    return 'READY'
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[CRIBAL][CONDICIONES] ${tenderId}: falló — ${message}`)
    await prisma.tenderConditions
      .update({ where: { globalTenderId: tenderId }, data: { status: 'FAILED', error: message.slice(0, 2000) } })
      .catch(() => undefined)
    return 'FAILED'
  }
}
