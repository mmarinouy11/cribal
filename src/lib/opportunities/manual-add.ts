// OPP-MANUAL: a user adds one ARCE call by hand ("1395077" or its detail-page
// link). The flow: already following it → return it; daily limit; read the
// call from ARCE (shared cache + retries); already closed → reject, create
// nothing; the same AI analysis as the criba; then ALWAYS create the
// opportunity (even under the company's minimum score), NUEVA, source
// "manual". Everything with side effects comes in through ManualAddDeps so the
// flow is unit-tested without a database or the network.

import he from 'he'
import { fixArceInvertedQuestion } from '../text/arce-quirks'
import type { NormalizedTender } from '../pipeline/normalizer'
import type { ClassificationResult } from '../pipeline/classifier'
import type { TenderItemsForMatch } from '../pipeline/keywordFilter'
import { isClosingInPast } from '../dates'

/** Opportunity.source of a call a user added by hand. */
export const MANUAL_SOURCE = 'manual'
/** Run.kind of the synthetic run that owns a company's manual additions. */
export const MANUAL_RUN_KIND = 'manual'
/** Manual additions a company may make per Montevideo day. */
export const MANUAL_DAILY_LIMIT = 20

export const ARCE_DETAIL_BASE = 'https://www.comprasestatales.gub.uy/consultas/detalle/id'

export const MANUAL_MESSAGES = {
  invalid: 'Pegá el número del llamado (por ejemplo 1395077) o el link de ARCE.',
  existing: 'Ya lo estás siguiendo.',
  limit: `Llegaste al límite de ${MANUAL_DAILY_LIMIT} llamados agregados a mano por día. Probá de nuevo mañana.`,
  arceDown: 'No pudimos leer ARCE ahora, probá en unos minutos.',
  notFound: 'No encontramos ese llamado en ARCE. Revisá el número.',
  aiFailed: 'No pudimos analizar el llamado ahora, probá en unos minutos.',
  created: 'Listo, agregamos el llamado.',
} as const

/**
 * The ARCE tender id in what the user pasted: the bare number, or a
 * comprasestatales link to the call (detail page, call view, with a trailing
 * slash, a query string or a fragment). Null when there is none. Pure.
 */
export function parseArceTenderId(input: string): string | null {
  const text = input.trim()
  if (/^\d{4,9}$/.test(text)) return text
  if (!/comprasestatales\.gub\.uy/i.test(text)) return null
  const match = text.match(/\/id\/(\d{4,9})(?=[/?#]|$)/i)
  return match ? match[1] : null
}

/** The canonical detail-page link of a call. */
export function arceDetailUrl(tenderId: string): string {
  return `${ARCE_DETAIL_BASE}/${tenderId}`
}

/** ARCE's answer for an id that does not exist ("La compra seleccionada no existe"). */
export function isMissingTenderPage(html: string): boolean {
  return /la\s+compra\s+seleccionada\s+no\s+existe/i.test(html) && !/class="buy-object"/i.test(html)
}

const TENDER_TYPES = [
  'Licitación Pública',
  'Licitación Abreviada',
  'Compra Directa',
  'Concurso de Precios',
  'Compra por Excepción',
  'Convenio Marco',
  'Llamado a Expresiones de Interés',
  'Pregón',
  'Arrendamiento de Obra',
]

function plain(html: string): string {
  return fixArceInvertedQuestion(
    he
      .decode(html.replace(/<[^>]*>/g, ' '))
      .replace(/[\s\u00a0]+/g, ' ')
      .trim()
  )
}

/**
 * The heading of a detail page: "Licitación Pública 97/2026" and the buyer
 * ("Inciso | Unidad ejecutora" → the last part, as the feed's organismo). Pure.
 */
export function parseDetailHeading(html: string): { heading: string; organismo: string; tenderType: string } {
  const h2 = html.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i)?.[1] ?? ''
  const span = h2.match(/<span[^>]*class="[^"]*\bsmall\b[^"]*"[^>]*>([\s\S]*?)<\/span>/i)
  const heading = plain(span ? h2.replace(span[0], ' ') : h2)
  const buyer = span ? plain(span[1]) : ''
  const parts = buyer.split('|').map((part) => part.trim()).filter(Boolean)
  const organismo = parts.length > 0 ? parts[parts.length - 1] : ''
  const lower = heading.toLowerCase()
  const tenderType = TENDER_TYPES.find((type) => lower.includes(type.toLowerCase())) ?? 'Otro'
  return { heading, organismo, tenderType }
}

/** What the feed already stored for the call (global_tenders), when it came through RSS. */
export interface FeedRow {
  title: string | null
  rssContent: string | null
  publicationDate: Date | null
}

/**
 * The call as the criba sees it (NormalizedTender), from the feed row when the
 * call came through RSS, else from the detail page (heading + buyer, the
 * object as the description). Pure.
 */
export function buildManualTender(input: {
  tenderId: string
  html: string
  feed: FeedRow | null
  objectDescription: string | null
  publicationDate: Date | null
}): NormalizedTender {
  const { heading, organismo, tenderType } = parseDetailHeading(input.html)
  const feedTitle = input.feed?.title ? plain(input.feed.title) : ''
  const feedText = input.feed?.rssContent ? plain(input.feed.rssContent) : ''
  const title = feedTitle || [heading, organismo].filter(Boolean).join(' | ') || `Llamado ${input.tenderId}`
  const description = (feedText || input.objectDescription || '').slice(0, 800)
  return {
    tenderId: input.tenderId,
    opportunityId: `arce|${input.tenderId}`,
    title,
    description,
    url: arceDetailUrl(input.tenderId),
    publicationDate: input.feed?.publicationDate ?? input.publicationDate,
    organismo: organismo || (feedTitle.includes('|') ? feedTitle.split('|').pop()?.trim() ?? '' : ''),
    tenderType: tenderType !== 'Otro' ? tenderType : TENDER_TYPES.find((t) => title.toLowerCase().includes(t.toLowerCase())) ?? 'Otro',
    source: 'ARCE',
  }
}

function pad2(value: number): string {
  return value.toString().padStart(2, '0')
}

/**
 * Why a manual addition is refused because the call already closed, or null
 * when it is open. A resolution state on the page (awarded, void, without
 * effect…) is final; else a closing date in the past. A call without a known
 * closing date is accepted: the user asked for it explicitly. Pure.
 */
export function manualClosedMessage(adjudication: string | null, closing: Date | null, now: Date): string | null {
  if (adjudication) {
    const state = adjudication.toLowerCase()
    if (state.startsWith('adjudicad')) return 'Este llamado ya fue adjudicado.'
    if (state.startsWith('desiert')) return 'Este llamado ya cerró: quedó desierto.'
    if (state.startsWith('sin efecto')) return 'Este llamado ya cerró: quedó sin efecto.'
    return `Este llamado ya cerró (${adjudication.toLowerCase()}).`
  }
  if (closing && isClosingInPast(closing, now)) {
    // Stored as Montevideo wall time: the UTC fields are the wall numbers.
    return `Este llamado ya cerró el ${pad2(closing.getUTCDate())}/${pad2(closing.getUTCMonth() + 1)}.`
  }
  return null
}

/** A call read from ARCE for a manual addition. */
export interface ManualTenderRead {
  tender: NormalizedTender
  /** The page's resolution state ("Adjudicada totalmente", "Desierta"…), or null. */
  adjudication: string | null
  closingDate: Date | null
  /** Items / article codes for the classifier (may be empty). */
  items: TenderItemsForMatch | null
}

export type ArceReadResult =
  | { kind: 'ok'; read: ManualTenderRead }
  | { kind: 'not_found' }
  | { kind: 'unavailable'; error: string }

export interface ExistingOpportunity {
  id: string
  source: string
}

export interface ManualOpportunityData {
  tender: NormalizedTender
  result: ClassificationResult
  closingDate: Date | null
}

/** The side effects of a manual addition (Prisma / ARCE / the AI in production). */
export interface ManualAddDeps {
  now: () => Date
  /** The company's opportunity for this call (any source), or null. */
  findExisting: (companyId: string, opportunityId: string) => Promise<ExistingOpportunity | null>
  /** Manual additions of the company since the start of its (Montevideo) day. */
  countManualToday: (companyId: string, now: Date) => Promise<number>
  readTender: (tenderId: string) => Promise<ArceReadResult>
  /** The criba's AI analysis for this company; throws when the AI failed. */
  classify: (companyId: string, read: ManualTenderRead) => Promise<{ result: ClassificationResult | null; costUsd: number }>
  /**
   * Store the opportunity (NUEVA, source manual). `replaceId` is an onboarding
   * calibration record of the same call, turned into the manual one. Returns
   * the existing id when another request created it meanwhile.
   */
  save: (companyId: string, data: ManualOpportunityData, replaceId: string | null) => Promise<{ id: string; created: boolean }>
  /** Best-effort follow-up (detail enrichment, conditions queue). Never throws. */
  afterCreate: (companyId: string, id: string, tender: NormalizedTender) => Promise<void>
  log: (line: string) => void
}

export type ManualAddOutcome =
  | { kind: 'created'; opportunityId: string; score: number; belowThreshold: boolean; message: string }
  | { kind: 'existing'; opportunityId: string; message: string }
  | { kind: 'rejected'; reason: 'invalid' | 'limit' | 'closed' | 'not_found' | 'arce_down' | 'ai_failed'; message: string }

/** When the AI returned nothing usable for the call: keep it, scored 0, with a neutral note. */
export function fallbackClassification(tender: NormalizedTender): ClassificationResult {
  return {
    opportunityId: tender.opportunityId,
    score: 0,
    category: '',
    summary: 'No pudimos analizar este llamado con IA; revisalo en ARCE.',
    recommendedPlay: '',
  }
}

/** Add one ARCE call to a company by hand (see the module comment). */
export async function addManualOpportunity(
  companyId: string,
  input: string,
  minimumScore: number,
  deps: ManualAddDeps
): Promise<ManualAddOutcome> {
  const tenderId = parseArceTenderId(input)
  if (!tenderId) return { kind: 'rejected', reason: 'invalid', message: MANUAL_MESSAGES.invalid }
  const opportunityId = `arce|${tenderId}`
  const now = deps.now()

  // 1. Already following it (an onboarding calibration mark does not count).
  const existing = await deps.findExisting(companyId, opportunityId)
  if (existing && existing.source !== 'onboarding') {
    return { kind: 'existing', opportunityId: existing.id, message: MANUAL_MESSAGES.existing }
  }

  // Daily limit (only real additions count; a duplicate above did not).
  if ((await deps.countManualToday(companyId, now)) >= MANUAL_DAILY_LIMIT) {
    return { kind: 'rejected', reason: 'limit', message: MANUAL_MESSAGES.limit }
  }

  // 2. Read the call from ARCE (shared cache, retries).
  const read = await deps.readTender(tenderId)
  if (read.kind === 'not_found') return { kind: 'rejected', reason: 'not_found', message: MANUAL_MESSAGES.notFound }
  if (read.kind === 'unavailable') {
    deps.log(`[CRIBAL][MANUAL] empresa=${companyId} llamado=${tenderId} arce_no_disponible error=${read.error}`)
    return { kind: 'rejected', reason: 'arce_down', message: MANUAL_MESSAGES.arceDown }
  }

  // 3. Already closed: create nothing.
  const closed = manualClosedMessage(read.read.adjudication, read.read.closingDate, now)
  if (closed) {
    deps.log(`[CRIBAL][MANUAL] empresa=${companyId} llamado=${tenderId} rechazado=cerrado`)
    return { kind: 'rejected', reason: 'closed', message: closed }
  }

  // 4. The criba's AI analysis for this company.
  let classified: { result: ClassificationResult | null; costUsd: number }
  try {
    classified = await deps.classify(companyId, read.read)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    deps.log(`[CRIBAL][MANUAL] empresa=${companyId} llamado=${tenderId} ia_fallo=${message}`)
    return { kind: 'rejected', reason: 'ai_failed', message: MANUAL_MESSAGES.aiFailed }
  }
  const result = classified.result ?? fallbackClassification(read.read.tender)

  // 5. Always create it, even under the company's minimum score.
  const saved = await deps.save(
    companyId,
    { tender: read.read.tender, result, closingDate: read.read.closingDate },
    existing?.source === 'onboarding' ? existing.id : null
  )
  deps.log(
    `[CRIBAL][MANUAL] empresa=${companyId} llamado=${tenderId} puntaje=${result.score} ` +
      `cost_usd=${classified.costUsd.toFixed(4)} ${saved.created ? 'creada' : 'ya_existente'}`
  )
  if (!saved.created) return { kind: 'existing', opportunityId: saved.id, message: MANUAL_MESSAGES.existing }
  await deps.afterCreate(companyId, saved.id, read.read.tender)
  return {
    kind: 'created',
    opportunityId: saved.id,
    score: result.score,
    belowThreshold: result.score < minimumScore,
    message: MANUAL_MESSAGES.created,
  }
}
