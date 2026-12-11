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
  PARTICULARS_TOOL_NAME,
  QUOTING_INSTRUCTION,
  QUOTING_TOOL_NAME,
  REQUIREMENTS_INSTRUCTION,
  REQUIREMENTS_TOOL_NAME,
  type SourceDocument,
} from './prompt'
import {
  PARTICULARS_TOOL_SCHEMA,
  QUOTING_TOOL_SCHEMA,
  REQUIREMENTS_TOOL_SCHEMA,
  SCHEMA_VERSION,
  TOOL_INPUT_SCHEMA,
  type TenderConditionsData,
} from './schema'
import {
  normalizeParticularsInput,
  normalizeQuotingInput,
  normalizeRequirementsInput,
  normalizeSummaryInput,
  requirementsExpected,
  REQUIREMENTS_EXPECTED_WORDS,
  type BlockDiagnostics,
  type RequirementsResult,
} from './normalize'
import type { StoredConditions } from './stored'
import { verifyCitations, type UnverifiedCitation, type VerificationCount } from './verify'
import { verifyValues, type ValueMismatch } from './value-check'
import { documentKind, openingFromRecord } from './document-kind'
import { dedupeParticulars } from './dedupe'
import { isAutoCheck, matchRequirements, planRemap, type RequirementMatch } from './remap'
import { requirementHandling } from './requirements'
import { readStoredConditions } from './view'
import { MAX_ATTEMPTS } from './limits'
import { applyArceDates, type ArceDates } from './arce-dates'
import { arceDatesOf } from './load'
import { uncachedInput, usageCostUsd, usdText } from '@/lib/ai/pricing'
import { aiErrorReason, classifyAiError, isProviderError, logAiError, needsAdmin, type ClassifiedAiError } from '@/lib/ai/errors'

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
  const cached = u.cacheWriteTokens + u.cacheReadTokens > 0
  const split = cached
    ? ` (${uncachedInput(u)} sin caché, ${u.cacheWriteTokens} escritos en caché, ${u.cacheReadTokens} leídos de caché)`
    : u.inputTokens > 0
      ? ' (todo sin caché)'
      : ''
  return `${u.inputTokens}+${u.outputTokens} tokens${split} ≈ ${usdText(generationCostUsd(u))}`
}

/** A generation above this (USD) is flagged in the log. */
export const COST_WARNING_USD = 0.5

/** Estimated cost of a generation's model calls (pure). */
export function generationCostUsd(u: TokenUsage): number {
  return usageCostUsd(MODEL, u)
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

/** ARCE's closing / opening of a call (from any company's opportunity; public data). */
async function arceDatesOfTender(tenderId: string): Promise<ArceDates> {
  const opportunity = await runUnscoped("ARCE's dates of a public tender, to reconcile its pliego's dates", () =>
    prisma.opportunity.findFirst({
      where: { OR: [{ externalId: tenderId }, { opportunityId: tenderId }], closingDate: { not: null } },
      select: { closingDate: true, openingDate: true },
      orderBy: { updatedAt: 'desc' },
    })
  )
  return opportunity ? arceDatesOf(opportunity) : { closing: null, opening: null }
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

/**
 * The provider failed (no credit, bad key, throttled, down, no answer) — not
 * the answer. The whole generation fails and the previous version stays.
 */
export class ProviderError extends Error {
  constructor(
    readonly failure: ClassifiedAiError,
    readonly usage: TokenUsage
  ) {
    super(`proveedor de IA: ${aiErrorReason(failure.type)} (${failure.type}${failure.httpStatus ? ` ${failure.httpStatus}` : ''}): ${failure.message}`)
    this.name = 'ProviderError'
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

// Every tool in every call, always in this order: the tools + system cache
// (with the documents) then survives the tool_choice change between calls.
const TOOLS: Anthropic.Tool[] = [
  {
    name: CONDITIONS_TOOL_NAME,
    description: 'Registra el resumen breve, las particularidades y los criterios de evaluación, con citas literales.',
    input_schema: TOOL_INPUT_SCHEMA as unknown as Anthropic.Tool.InputSchema,
  },
  {
    name: QUOTING_TOOL_NAME,
    description: 'Registra cómo se cotiza (moneda, IVA, cotización parcial, precio máximo, ajuste) y las fechas clave, con citas literales.',
    input_schema: QUOTING_TOOL_SCHEMA as unknown as Anthropic.Tool.InputSchema,
  },
  {
    name: REQUIREMENTS_TOOL_NAME,
    description: 'Registra la lista de requisitos para presentar oferta, cada uno con su cita literal.',
    input_schema: REQUIREMENTS_TOOL_SCHEMA as unknown as Anthropic.Tool.InputSchema,
  },
  {
    name: PARTICULARS_TOOL_NAME,
    description: 'Registra solo las particularidades del llamado, con su cita literal.',
    input_schema: PARTICULARS_TOOL_SCHEMA as unknown as Anthropic.Tool.InputSchema,
  },
]

function words(docs: readonly SourceDocument[]): number {
  return docs.reduce((n, d) => n + (d.text.match(/\S+/g)?.length ?? 0), 0)
}

function logRaw(diagnostics: BlockDiagnostics, step: string): void {
  for (const [block, sample] of Object.entries(diagnostics.raw)) {
    console.warn(`[CRIBAL][CONDICIONES] ${block} (${step}) no llegó con la forma esperada; valor crudo: ${sample}`)
  }
}

/**
 * Three forced tool calls over the same cached context (call + documents in
 * the system prompt), each block with a small schema of its own:
 *  1. registrar_condiciones — overview, particulars, evaluation criteria;
 *  2. report_quoting — quoting and key dates;
 *  3. report_requirements — the requirements.
 * Every block that comes as text is recovered (lib normalize.ts) and its raw
 * value logged. An unusable block — or an empty one where a long pliego must
 * have it (particulars, quoting, requirements) — gets ONE repair turn with a
 * dedicated tool; if it still fails the extraction is READY with a visible
 * "missing" flag, never a silent empty block. Tokens of every call count.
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
  let calls = 0
  const ask = async (tool: string, messages: Anthropic.MessageParam[]) => {
    let response: Anthropic.Message
    try {
      response = await client.messages.create({
        model: MODEL,
        max_tokens: 8000,
        system,
        tools: TOOLS,
        tool_choice: { type: 'tool', name: tool },
        messages,
      })
    } catch (error) {
      // A provider failure in ANY call aborts the whole extraction (never a block "missing").
      const failure = classifyAiError(error)
      if (isProviderError(failure.type)) {
        logAiError(`condiciones del llamado (${tool})`, error)
        throw new ProviderError(failure, { ...usage })
      }
      throw error
    }
    const u = response.usage
    const write = u.cache_creation_input_tokens ?? 0
    const read = u.cache_read_input_tokens ?? 0
    // Every call shares the cached prefix (tools + system with the documents):
    // the first one writes it, the others — repairs included — must read it.
    calls++
    if (calls > 1 && read === 0) {
      console.warn(
        `[CRIBAL][CONDICIONES] caché no leído en la llamada ${calls} (${tool}): ${u.input_tokens} sin caché, ${write} escritos — el prefijo cambió o venció`
      )
    } else if (calls === 1 && write === 0 && read === 0 && u.input_tokens > 4000) {
      console.warn(`[CRIBAL][CONDICIONES] el documento no entró en caché (${u.input_tokens} tokens sin caché en la primera llamada)`)
    }
    usage.inputTokens += u.input_tokens + write + read
    usage.outputTokens += u.output_tokens
    usage.cacheWriteTokens += write
    usage.cacheReadTokens += read
    const block = response.content.find((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use' && b.name === tool)
    return { response, block }
  }
  /** The same conversation, the problem as the tool result, and another (or the same) tool forced. */
  const repair = (
    first: Anthropic.MessageParam,
    attempt: Awaited<ReturnType<typeof ask>>,
    block: Anthropic.ToolUseBlock,
    tool: string,
    problem: string
  ) =>
    ask(tool, [
      first,
      { role: 'assistant', content: attempt.response.content },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: block.id, is_error: true, content: problem }] },
    ])
  const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))
  const warnings: string[] = []
  const fail = (message: string) => new ExtractionError(message, { ...usage }, warnings)
  const long = words(docs) > REQUIREMENTS_EXPECTED_WORDS

  // 1. Overview, particulars, criteria.
  const mainTurn: Anthropic.MessageParam = { role: 'user', content: CONDITIONS_INSTRUCTION }
  let summary: Extract<ReturnType<typeof normalizeSummaryInput>, { ok: true }>
  let particularsMissing = false
  try {
    const attempt = await ask(CONDITIONS_TOOL_NAME, [mainTurn])
    if (!attempt.block) throw new Error('El modelo no devolvió la herramienta de condiciones')
    let first = normalizeSummaryInput(attempt.block.input)
    logRaw(first.diagnostics, 'condiciones')
    if (!first.ok) {
      const repaired = await repair(
        mainTurn,
        attempt,
        attempt.block,
        CONDITIONS_TOOL_NAME,
        `La respuesta no es válida: ${first.error}. Corregí SOLO eso y volvé a llamar a ${CONDITIONS_TOOL_NAME} con todos los datos (las listas como arrays JSON, las citas de hasta 300 caracteres).`
      )
      const second = repaired.block ? normalizeSummaryInput(repaired.block.input) : null
      if (!second?.ok) {
        warnings.push(...first.warnings, ...(second?.warnings ?? []))
        throw new Error(`Respuesta inválida (también tras reparar): ${second && !second.ok ? second.error : 'sin herramienta'}`)
      }
      warnings.push(`reparada tras: ${first.error}`)
      first = second
    }
    summary = first
    warnings.push(...summary.warnings)
    // Particulars unusable (or empty in a long pliego): one turn with their own tool.
    const pState = summary.diagnostics.state.particulars
    if (pState === 'unusable' || (pState === 'empty' && long)) {
      const problem =
        pState === 'unusable'
          ? '"particulars" no llegó como un array JSON.'
          : 'La lista de particularidades llegó vacía; revisá si el pliego tiene datos que no son requisitos, cotización, fechas ni criterios.'
      try {
        const repaired = await repair(
          mainTurn,
          attempt,
          attempt.block,
          PARTICULARS_TOOL_NAME,
          `${problem} Llamá a ${PARTICULARS_TOOL_NAME} con "particulars" como array JSON de objetos (no texto); [] si de verdad no hay.`
        )
        const read = repaired.block ? normalizeParticularsInput(repaired.block.input) : null
        if (read) logRaw(read.diagnostics, 'particularidades')
        const state = read?.diagnostics.state.particulars
        if (read && state === 'ok') {
          summary = { ...summary, data: { ...summary.data, particulars: read.particulars } }
          warnings.push(`particularidades reparadas tras: ${problem}`, ...read.warnings)
        } else if (pState === 'unusable' && state !== 'empty') {
          particularsMissing = true
        }
      } catch (error) {
        if (error instanceof ProviderError) throw error
        warnings.push(`particularidades: ${errorText(error)}`)
        particularsMissing = pState === 'unusable'
      }
    }
  } catch (error) {
    if (error instanceof ProviderError) throw error
    throw fail(errorText(error))
  }
  if (particularsMissing) warnings.push('particularidades no extraídas')

  // 2. Quoting and key dates, on their own.
  const quotingTurn: Anthropic.MessageParam = { role: 'user', content: QUOTING_INSTRUCTION }
  let quotingPart = normalizeQuotingInput({}).data
  let quotingMissing = false
  try {
    const attempt = await ask(QUOTING_TOOL_NAME, [quotingTurn])
    const first = attempt.block ? normalizeQuotingInput(attempt.block.input) : null
    if (first) logRaw(first.diagnostics, 'cotización')
    const qState = first?.diagnostics.state.quoting ?? 'unusable'
    let finalState = qState
    if (first) {
      quotingPart = first.data
      warnings.push(...first.warnings)
    }
    if (attempt.block && (qState === 'unusable' || (qState === 'empty' && long))) {
      const problem =
        qState === 'unusable' ? '"quoting" no llegó como un objeto JSON.' : '"quoting" llegó vacío, pero el pliego es extenso.'
      const repaired = await repair(
        quotingTurn,
        attempt,
        attempt.block,
        QUOTING_TOOL_NAME,
        `${problem} Volvé a llamar a ${QUOTING_TOOL_NAME} con "quoting" y "dates" como objetos JSON (no texto): moneda, base de IVA y cotización parcial según el pliego; un campo sin dato es null.`
      )
      const second = repaired.block ? normalizeQuotingInput(repaired.block.input) : null
      if (second) logRaw(second.diagnostics, 'cotización, reparación')
      const sState = second?.diagnostics.state.quoting ?? 'unusable'
      if (second && sState === 'ok') {
        quotingPart = {
          quoting: second.data.quoting,
          dates: second.diagnostics.state.dates === 'ok' ? second.data.dates : quotingPart.dates,
        }
        warnings.push(`cotización reparada tras: ${problem}`, ...second.warnings)
      }
      finalState = second && sState === 'ok' ? 'ok' : qState
    }
    quotingMissing = finalState === 'unusable' || (finalState === 'empty' && long)
  } catch (error) {
    if (error instanceof ProviderError) throw error
    warnings.push(`cotización: ${errorText(error)}`)
    quotingMissing = true
  }
  if (quotingMissing) warnings.push('forma de cotizar no extraída')

  // 3. Requirements, on their own.
  const reqTurn: Anthropic.MessageParam = { role: 'user', content: REQUIREMENTS_INSTRUCTION }
  const expected = requirementsExpected(
    [summary.data.overview, ...summary.data.particulars.map((p) => `${p.title} ${p.detail}`)].join(' '),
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
      const repaired = await repair(
        reqTurn,
        attempt,
        attempt.block,
        REQUIREMENTS_TOOL_NAME,
        `${problem} Volvé a llamar a ${REQUIREMENTS_TOOL_NAME} con "requirements" como array JSON de objetos (no texto), uno por requisito, con su cita literal.`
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
    if (error instanceof ProviderError) throw error
    // The rest is good: keep it, and say the requirements are missing.
    warnings.push(`requisitos: ${errorText(error)}`)
    requirementsMissing = true
  }
  if (requirementsMissing) warnings.push('requisitos no extraídos')

  const data: TenderConditionsData = {
    ...summary.data,
    ...quotingPart,
    requirements,
    ...(requirementsMissing ? { requirementsMissing: true } : {}),
    ...(quotingMissing ? { quotingMissing: true } : {}),
    ...(particularsMissing ? { particularsMissing: true } : {}),
  }
  return { data, usage, warnings }
}

/**
 * The update of a failed generation (pure): FAILED with the error, the tokens
 * spent — and never `data`, so the previous version stays as it was. A credit
 * / auth failure of the provider uses up the automatic attempts.
 */
export function failedRowUpdate(
  message: string,
  provider: ClassifiedAiError | null,
  spent: TokenUsage,
  carried: Pick<TokenUsage, 'inputTokens' | 'outputTokens'>
): Prisma.TenderConditionsUpdateInput {
  return {
    status: 'FAILED',
    error: message.slice(0, 2000),
    ...(provider && needsAdmin(provider.type) ? { attempts: MAX_ATTEMPTS } : {}),
    // Failed attempts count too: the next retry adds onto these.
    ...(spent.inputTokens + spent.outputTokens > 0
      ? { inputTokens: carried.inputTokens + spent.inputTokens, outputTokens: carried.outputTokens + spent.outputTokens }
      : {}),
  }
}

/**
 * One warning on one line, without "|" (the separator of the stored list —
 * zod's enum messages carry "'A' | 'B'…", which split one warning into many
 * "aviso:" lines in the backfill log). Pure.
 */
export function warningLine(warning: string): string {
  return warning.replace(/\s*\|\s*/g, ' / ').replace(/\s+/g, ' ').trim()
}

/** The text kept in `error` for a READY row with warnings (null when none). */
export function warningsText(warnings: readonly string[]): string | null {
  return warnings.length ? `warnings: ${warnings.map(warningLine).join(' | ')}`.slice(0, 2000) : null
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

/**
 * The requirements no longer in the pliego, accumulated across versions (key
 * and title), so the marks kept on them can still be named. Pure.
 */
export function retiredRequirements(
  before: StoredConditions,
  match: Pick<RequirementMatch, 'removed'>,
  current: readonly { key: string }[]
): { key: string; title: string }[] {
  const live = new Set(current.map((r) => r.key))
  const out = new Map<string, string>()
  for (const r of [...(before.retiredRequirements ?? []), ...match.removed.map((r) => ({ key: r.key, title: r.title }))]) {
    if (!live.has(r.key)) out.set(r.key, r.title)
  }
  return [...out].slice(-100).map(([key, title]) => ({ key, title }))
}

/** Provenance + verification, as stored (pure). */
export function storedConditions(
  input: TenderConditionsData,
  docs: readonly SourceDocument[],
  arce: ArceDates = { closing: null, opening: null }
): {
  stored: StoredConditions
  verification: VerificationCount & { valueMismatches: number }
  /** For the log: citations not found (with the closest fragment) and values not in their citation. */
  diagnostics: { unverified: UnverifiedCitation[]; mismatches: ValueMismatch[]; droppedParticulars: string[] }
} {
  let data = input
  // Each datum once: a particular that repeats a requirement is dropped.
  const deduped = dedupeParticulars(data.particulars ?? [], data.requirements)
  if (deduped.dropped.length) data = { ...data, particulars: deduped.kept }
  const unverified: UnverifiedCitation[] = []
  const mismatches: ValueMismatch[] = []
  const verification = {
    ...verifyCitations(data, new Map(docs.map((d) => [d.name, d.text])), unverified),
    valueMismatches: verifyValues(data, mismatches),
  }
  // A date that is ARCE's, or calculated from a relative rule, is not "out of
  // its citation" (the stored version keeps the model's value: the
  // reconciliation runs again when reading, with ARCE's current dates).
  const reconciled = applyArceDates({ ...data, documents: [], verification }, arce)
  const stillOut = (field: string) => {
    const r = reconciled
    if (field === 'dates.siteVisit') return r.dates.siteVisit?.citation.valueVerified === false
    if (field === 'dates.questionsDeadline') return r.dates.questionsDeadline?.citation.valueVerified === false
    if (field === 'dates.opening') return r.dates.opening?.citation.valueVerified === false
    const key = /^requirements\.(.+)\.dueAt$/.exec(field)?.[1]
    if (key) return r.requirements.find((q) => q.key === key)?.citation.valueVerified === false
    return true
  }
  const kept = mismatches.filter((m) => stillOut(m.field))
  mismatches.splice(0, mismatches.length, ...kept)
  verification.valueMismatches = kept.length
  const acta = docs.find((d) => d.kind === 'ACTA_APERTURA')
  return {
    stored: {
      ...data,
      documents: docs.map((d) => ({ name: d.name, url: d.url, ...(d.kind ? { kind: d.kind } : {}) })),
      verification,
      ...(acta ? { openingHeld: openingFromRecord(acta) } : {}),
    },
    verification,
    diagnostics: { unverified, mismatches, droppedParticulars: deduped.dropped.map((d) => `${d.particular.title} (repite «${d.requirement.title}»)`) },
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
      if (error instanceof ExtractionError || error instanceof ProviderError) spent = error.usage
      throw error
    })
    const { data, warnings } = extraction
    spent = extraction.usage
    // The row keeps what the whole cycle cost (earlier failed attempts too).
    const inputTokens = carried.inputTokens + spent.inputTokens
    const outputTokens = carried.outputTokens + spent.outputTokens
    const { stored, verification, diagnostics } = storedConditions(data, docs, await arceDatesOfTender(tenderId))
    // Marks stay with their requirement: match the new requirements with the
    // previous version and move every company's checks in the same transaction.
    const before = readStoredConditions(previous?.data)
    // Without requirements this version cannot say which ones are gone: the
    // marks stay where they are (no matching, nothing "ya no figura").
    const match = before && !stored.requirementsMissing ? matchRequirements(before.requirements, stored.requirements) : null
    if (before && stored.requirementsMissing) {
      console.warn(`[CRIBAL][CONDICIONES] ${tenderId}: requisitos no extraídos — las marcas de las empresas no se tocan`)
    }
    if (before && match) stored.retiredRequirements = retiredRequirements(before, match, stored.requirements)
    // What this version cost: this run's calls (cache split) — the row's
    // inputTokens / outputTokens also carry earlier failed attempts.
    stored.cost = { usd: Number(generationCostUsd(spent).toFixed(4)), ...spent }
    const remap = await runUnscoped("keep every company's requirement marks when a call's shared conditions are replaced", () =>
      prisma.$transaction(async (tx) => {
        await tx.tenderConditions.update({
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
        if (!before || !match) return null
        const opportunities = await tx.opportunity.findMany({
          where: { OR: [{ externalId: tenderId }, { opportunityId: tenderId }, { opportunityId: `arce|${tenderId}` }] },
          select: { id: true },
        })
        const rows = await tx.requirementCheck.findMany({
          where: { opportunityId: { in: opportunities.map((o) => o.id) } },
          select: { id: true, opportunityId: true, requirementKey: true, status: true, note: true },
        })
        // A requirement that changed handling loses its automatic coverage rows (never a person's mark).
        const oldHandling = new Map(before.requirements.map((r) => [r.key, requirementHandling(r)]))
        const dropAuto = rows.filter(
          (r) =>
            match.handlingChanged.includes(match.mapping.get(r.requirementKey) ?? '') &&
            isAutoCheck(r, oldHandling.get(r.requirementKey) ?? null)
        )
        if (dropAuto.length) await tx.requirementCheck.deleteMany({ where: { id: { in: dropAuto.map((r) => r.id) } } })
        const dropped = new Set(dropAuto.map((r) => r.id))
        const kept = rows.filter((r) => !dropped.has(r.id))
        const plan = planRemap(kept, match.mapping)
        // Two phases (a temporary key first) so swapped keys never collide.
        for (const p of plan) await tx.requirementCheck.update({ where: { id: p.id }, data: { requirementKey: `~remap~${p.id}` } })
        for (const p of plan) await tx.requirementCheck.update({ where: { id: p.id }, data: { requirementKey: p.key } })
        const removedKeys = new Set(match.removed.map((r) => r.key))
        const orphaned = kept.filter((r) => removedKeys.has(r.requirementKey) && !isAutoCheck(r, oldHandling.get(r.requirementKey) ?? null))
        return { moved: plan.length, autoDropped: dropAuto.length, orphaned: orphaned.length }
      })
    )
    if (match && (match.mapping.size || match.removed.length)) {
      const renamed = [...match.mapping].filter(([o, n]) => o !== n).map(([o, n]) => `${o} → ${n}`)
      console.log(
        `[CRIBAL][CONDICIONES] ${tenderId}: requisitos emparejados con la versión anterior: ${renamed.length} renombrado(s)${
          renamed.length ? ` (${renamed.join(', ')})` : ''
        }, ${match.removed.length} ya no figuran; marcas movidas: ${remap?.moved ?? 0}, coberturas automáticas borradas: ${
          remap?.autoDropped ?? 0
        }, marcas de requisitos que ya no figuran: ${remap?.orphaned ?? 0}`
      )
    }
    console.log(
      `[CRIBAL][CONDICIONES] ${tenderId}: listo (${docs.length} documento(s), ${verification.verified}/${verification.total} citas verificadas (${verification.approx ?? 0} aproximadas), ${verification.valueMismatches} valor(es) fuera de su cita, ${tokensText(spent)}${
        carried.inputTokens + carried.outputTokens > 0 ? `; con intentos anteriores: ${inputTokens}+${outputTokens}` : ''
      })`
    )
    for (const u of diagnostics.unverified) {
      console.warn(
        `[CRIBAL][CONDICIONES] ${tenderId}: cita no verificada en ${u.document}: "${u.quote.slice(0, 300)}" — lo más parecido (${u.similarity.toFixed(
          2
        )}): "${u.fragment.slice(0, 300)}"`
      )
    }
    for (const d of diagnostics.droppedParticulars) console.log(`[CRIBAL][CONDICIONES] ${tenderId}: particularidad descartada: ${d}`)
    for (const m of diagnostics.mismatches) {
      console.warn(`[CRIBAL][CONDICIONES] ${tenderId}: valor fuera de su cita en ${m.field}: "${m.value}" — cita: "${m.quote.slice(0, 300)}"`)
    }
    if (stored.openingHeld) {
      const o = stored.openingHeld
      console.log(
        `[CRIBAL][CONDICIONES] ${tenderId}: el llamado ya tuvo apertura (${o.citation.document}; fecha ${o.date ?? '—'}, ${
          o.offersCount ?? '?'
        } oferta(s))`
      )
    }
    const usd = generationCostUsd(spent)
    if (usd > COST_WARNING_USD) {
      console.warn(`[CRIBAL][CONDICIONES] ${tenderId}: generación cara — ${usdText(usd)} (más de ${usdText(COST_WARNING_USD)}): ${tokensText(spent)}`)
    }
    if (warnings.length) console.warn(`[CRIBAL][CONDICIONES] ${tenderId}: ${warnings.length} aviso(s): ${warnings.map(warningLine).join(' | ')}`)
    return result('READY')
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const tokens = spent.inputTokens + spent.outputTokens > 0 ? ` (${tokensText(spent)} gastados)` : ''
    // The provider failed: FAILED, the previous version (data) untouched, no
    // matching, no requirement_checks touched. Credit / auth: no automatic
    // retries until an admin fixes it (Reintentar / backfill start over).
    const provider = error instanceof ProviderError ? error.failure : null
    console.error(
      `[CRIBAL][CONDICIONES] ${tenderId}: falló — ${message}${tokens}${
        provider && previous?.data ? ' — se conserva la versión anterior' : ''
      }${provider && needsAdmin(provider.type) ? ' — sin reintentos automáticos hasta que un admin lo resuelva' : ''}`
    )
    await prisma.tenderConditions
      .update({ where: { globalTenderId: tenderId }, data: failedRowUpdate(message, provider, spent, carried) })
      .catch(() => undefined)
    return result('FAILED')
  }
}
