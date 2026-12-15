import { isClosingInPast } from '@/lib/dates'

// An unknown closing date must not count as "open". ARCE drops the dates from a
// call's detail page once it closes, so "no date" is often "already closed" —
// above all for old onboarding samples. These pure rules decide what to do with
// a tender whose closing date we could not learn.

/** A tender published longer ago than this with no known closing is treated as closed. */
export const STALE_UNKNOWN_CLOSING_DAYS = 21

const DAY_MS = 24 * 60 * 60 * 1000

/** Shown in lists, fichas and emails instead of a closing date we do not know. */
export const UNKNOWN_CLOSING_LABEL = 'Sin fecha de cierre informada · verificá en ARCE'

export type PromotionDecision =
  | { promote: true; closingDate: Date }
  | { promote: false; reason: 'adjudicada' | 'vencida' | 'sin_fecha' }

/**
 * Promote an onboarding sample to the pipeline only when the call is confirmed
 * open: a closing date known (detail page "Recepción de ofertas hasta", the RSS
 * text, or a stored one, in that order) and still in the future. A resolved call
 * is "adjudicada", a past closing "vencida", and no date at all "sin_fecha".
 */
export function promotionDecision(
  input: {
    adjudicated: boolean
    detailClosing: Date | null
    rssClosing: Date | null
    storedClosing: Date | null
  },
  now: Date
): PromotionDecision {
  if (input.adjudicated) return { promote: false, reason: 'adjudicada' }
  const closing = input.detailClosing ?? input.rssClosing ?? input.storedClosing
  if (!closing) return { promote: false, reason: 'sin_fecha' }
  if (isClosingInPast(closing, now)) return { promote: false, reason: 'vencida' }
  return { promote: true, closingDate: closing }
}

export type UnknownClosingDecision =
  /** The closing date is known: nothing to decide here. */
  | 'known'
  /** No closing date and published more than 21 days ago: mark CERRADA. */
  | 'close'
  /** No closing date but recent (or publication unknown): keep, labelled. */
  | 'keep-unknown'

/**
 * After enrichment and the RSS fallback: a NUEVA opportunity still without a
 * closing date (no open signal) is closed when it was published more than
 * STALE_UNKNOWN_CLOSING_DAYS ago; otherwise it is kept and shown with
 * UNKNOWN_CLOSING_LABEL. Triaged opportunities (the user's decision) are never
 * closed here.
 */
export function unknownClosingDecision(
  opp: { status: string; closingDate: Date | null; publicationDate: Date | null },
  now: Date
): UnknownClosingDecision {
  if (opp.closingDate) return 'known'
  if (opp.status !== 'NUEVA') return 'keep-unknown'
  if (opp.publicationDate && now.getTime() - opp.publicationDate.getTime() > STALE_UNKNOWN_CLOSING_DAYS * DAY_MS) {
    return 'close'
  }
  return 'keep-unknown'
}

/** The bare ARCE id ("1372026") of an opportunity, for the shared global_tenders table. */
export function arceTenderId(opp: { externalId: string | null; opportunityId: string }): string {
  return opp.externalId || opp.opportunityId.replace(/^arce\|/, '')
}

/**
 * Why a NUEVA pipeline opportunity should be closed by the one-off cleanup
 * (npm run fix:stale-open), or null to leave it:
 *  - its enrichment stored an adjudication (enrichment writes an OBJECT with a
 *    `resolution` into similarAdjudications; market analysis writes an array),
 *    or the cached ARCE detail page shows a resolution state (`detailState`);
 *  - no closing date and published more than 21 days ago.
 */
export function staleOpenReason(
  opp: { status: string; closingDate: Date | null; publicationDate: Date | null; similarAdjudications: unknown },
  detailState: string | null,
  now: Date
): string | null {
  if (opp.status !== 'NUEVA') return null
  const stored = opp.similarAdjudications
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
    const resolution = (stored as { resolution?: unknown }).resolution
    return `adjudicación (${typeof resolution === 'string' && resolution ? resolution : 'enriquecimiento'})`
  }
  if (detailState) return `adjudicación (${detailState})`
  if (unknownClosingDecision(opp, now) === 'close') return 'sin fecha y antigua'
  return null
}

/** Why a candidate is dropped before the AI because the call is already closed. */
export type ClosedBeforeAiReason = 'adjudicada' | 'vencida' | 'sin_fecha_antigua'

/** What we know about a candidate's closing before classifying it. */
export interface ClosingEvidence {
  /** The ARCE detail page shows a resolution (adjudicada, desierta, …). */
  adjudicated: boolean
  /** The detail page answered; on an ARCE miss "no date" proves nothing. */
  detailFetched: boolean
  /** "Recepción de ofertas hasta" from the detail page, else from the RSS text (wall time). */
  closing: Date | null
  publicationDate: Date | null
}

/**
 * MAIL1.3: the same rule the digest applies, used before spending AI tokens on
 * a candidate — drop it when it is already awarded, its closing date is past,
 * or it has no closing date and was published more than
 * STALE_UNKNOWN_CLOSING_DAYS ago. Null means "classify it". A candidate whose
 * detail page could not be read is never dropped for having no date.
 */
export function closedBeforeAiReason(evidence: ClosingEvidence, now: Date): ClosedBeforeAiReason | null {
  if (evidence.adjudicated) return 'adjudicada'
  if (evidence.closing) return isClosingInPast(evidence.closing, now) ? 'vencida' : null
  if (!evidence.detailFetched) return null
  const decision = unknownClosingDecision(
    { status: 'NUEVA', closingDate: null, publicationDate: evidence.publicationDate },
    now
  )
  return decision === 'close' ? 'sin_fecha_antigua' : null
}

/** Spanish note for the run's audit (RawPublication), per reason. */
export const CLOSED_BEFORE_AI_NOTE: Record<ClosedBeforeAiReason, string> = {
  adjudicada: 'Ya adjudicada; no se envía a la IA',
  vencida: 'Cierre de ofertas ya pasado; no se envía a la IA',
  sin_fecha_antigua: `Sin fecha de cierre y publicada hace más de ${STALE_UNKNOWN_CLOSING_DAYS} días; no se envía a la IA`,
}
