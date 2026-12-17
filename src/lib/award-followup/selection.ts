import { OpportunityStatus } from '@prisma/client'
import { closingInstantMs, montevideoToday } from '@/lib/dates'

// MKT3a: which calls are followed after their closing, and when each one is
// checked again. Pure (no DB, no network): the job in job.ts feeds it.
//
// A call is followed when some company is working it (PROCESANDO /
// PENDIENTE_RESPUESTA), bid on it (OFERTADA) or left quote lines / compliance
// marks on it. From its closing it is checked every day for 30 days, then once
// a week until 180 days, or until ARCE shows a final result.

export const DAILY_FOLLOW_UP_DAYS = 30
export const MAX_FOLLOW_UP_DAYS = 180
export const WEEKLY_INTERVAL_DAYS = 7

const MS_PER_DAY = 24 * 60 * 60 * 1000

export const AWARD_STATUSES = [
  'ADJUDICADA_TOTAL',
  'ADJUDICADA_PARCIAL',
  'DESIERTA',
  'SIN_EFECTO',
  'ANULADA',
  'OFERTAS_RECHAZADAS',
] as const
export type AwardStatus = (typeof AWARD_STATUSES)[number]

/** Every award status is a final result: the follow-up stops there. */
export function isFinalAwardStatus(status: string | null): boolean {
  return status !== null && (AWARD_STATUSES as readonly string[]).includes(status)
}

/**
 * The stored award status of an ARCE resolution label (adjudicationState):
 * "Adjudicada totalmente|parcialmente", "Desierta", "Sin efecto", "Ofertas
 * rechazadas" / "Rechazada", "Anulada" / "Revocada" / "Cancelada", or a bare
 * "Adjudicada" (no partial mention → total). Null for no label.
 */
export function awardStatusOf(label: string | null): AwardStatus | null {
  if (!label) return null
  const l = label.toLowerCase()
  if (l.startsWith('adjudicada parcialmente')) return 'ADJUDICADA_PARCIAL'
  if (l.startsWith('adjudicada')) return 'ADJUDICADA_TOTAL'
  if (l === 'desierta') return 'DESIERTA'
  if (l === 'sin efecto') return 'SIN_EFECTO'
  if (l.includes('rechazad')) return 'OFERTAS_RECHAZADAS'
  if (/^(anulada|revocada|cancelada)$/.test(l)) return 'ANULADA'
  return null
}

/** Statuses that put a call in follow-up by themselves. */
export const FOLLOW_UP_STATUSES: OpportunityStatus[] = [
  OpportunityStatus.PROCESANDO,
  OpportunityStatus.PENDIENTE_RESPUESTA,
  OpportunityStatus.OFERTADA,
]

/** Whether one company's opportunity puts its call in follow-up. */
export function opportunityNeedsFollowUp(opp: {
  status: OpportunityStatus
  quoteLines: number
  requirementChecks: number
  /** Opportunity.source: a call the user added by hand ("manual") counts as worked, even NUEVA. */
  source?: string
}): boolean {
  if (opp.source === MANUAL_FOLLOW_UP_SOURCE && opp.status !== OpportunityStatus.DESESTIMADA) return true
  return FOLLOW_UP_STATUSES.includes(opp.status) || opp.quoteLines > 0 || opp.requirementChecks > 0
}

/** Opportunity.source of the calls a user added by hand (OPP-MANUAL): worked by definition. */
export const MANUAL_FOLLOW_UP_SOURCE = 'manual'

/** The instant the follow-up of a call closing at `closing` (wall time) ends. */
export function followUpUntilFor(closing: Date): Date {
  return new Date(closingInstantMs(closing) + MAX_FOLLOW_UP_DAYS * MS_PER_DAY)
}

export type FollowUpReason =
  | 'no-closing' // no known closing date: nothing to anchor the window to
  | 'before-closing' // still open: the opening record / award can't exist yet
  | 'final' // ARCE already shows a final result
  | 'expired' // more than 180 days after the closing
  | 'checked-today' // daily phase, already checked today (Montevideo)
  | 'checked-this-week' // weekly phase, checked less than 7 days ago
  | 'daily'
  | 'weekly'
  | 'rss' // a new RSS publication of the call since the last check

export interface FollowUpInput {
  /** Closing date (Montevideo wall time, dates.ts convention). */
  closing: Date | null
  awardStatus: string | null
  awardCheckedAt: Date | null
  /** Latest RSS publication of the call seen in today's feeds (real instant). */
  rssPublishedAt?: Date | null
}

/** Whole Montevideo days from `from` to `to` (real instants). */
function civilDaysBetween(from: Date, to: Date): number {
  return Math.round((montevideoToday(to).getTime() - montevideoToday(from).getTime()) / MS_PER_DAY)
}

/** Whether the call is checked now, and why. */
export function followUpDecision(input: FollowUpInput, now: Date): { due: boolean; reason: FollowUpReason } {
  if (!input.closing) return { due: false, reason: 'no-closing' }
  const closingMs = closingInstantMs(input.closing)
  if (closingMs > now.getTime()) return { due: false, reason: 'before-closing' }
  if (isFinalAwardStatus(input.awardStatus)) return { due: false, reason: 'final' }
  if (now.getTime() > followUpUntilFor(input.closing).getTime()) return { due: false, reason: 'expired' }

  // A publication of the call after its closing (and after our last look) is
  // almost always its adjudication: check it now, whatever the cadence says.
  const lastLook = Math.max(closingMs, input.awardCheckedAt?.getTime() ?? 0)
  if (input.rssPublishedAt && input.rssPublishedAt.getTime() > lastLook) return { due: true, reason: 'rss' }

  const daysSinceClosing = (now.getTime() - closingMs) / MS_PER_DAY
  if (daysSinceClosing <= DAILY_FOLLOW_UP_DAYS) {
    if (input.awardCheckedAt && civilDaysBetween(input.awardCheckedAt, now) < 1) {
      return { due: false, reason: 'checked-today' }
    }
    return { due: true, reason: 'daily' }
  }
  if (input.awardCheckedAt && civilDaysBetween(input.awardCheckedAt, now) < WEEKLY_INTERVAL_DAYS) {
    return { due: false, reason: 'checked-this-week' }
  }
  return { due: true, reason: 'weekly' }
}

/** The closing that anchors a call's follow-up: the latest one any company has (a prórroga moves it). */
export function latestClosing(closings: readonly (Date | null)[]): Date | null {
  let latest: Date | null = null
  for (const c of closings) if (c && (!latest || c.getTime() > latest.getTime())) latest = c
  return latest
}

/** A run's tally: calls checked, of those the ones ARCE could not be read for, and what was new. */
export interface FollowUpTally {
  checked: number
  readErrors: number
  newActas: number
  newAwards: number
}

/** "[CRIBAL][SEGUIMIENTO] N llamados revisados, E con error de lectura, A actas nuevas, R adjudicaciones nuevas". */
export function followUpLogLine(counts: FollowUpTally, tag = '[CRIBAL][SEGUIMIENTO]'): string {
  return `${tag} ${counts.checked} llamados revisados, ${counts.readErrors} con error de lectura, ${counts.newActas} actas nuevas, ${counts.newAwards} adjudicaciones nuevas`
}

/** Nothing could be read (every checked call failed): the admin is told. */
export function nothingReadable(counts: FollowUpTally): boolean {
  return counts.checked > 0 && counts.readErrors === counts.checked
}

/**
 * Why ARCE could not be read for a call (null = it was): the page came from
 * nowhere or only from an old cached copy, or the record search could not
 * download a candidate and found nothing. A read error is never "no news".
 */
export function readProblem(
  page: { source: 'cache' | 'network' | 'stale' | 'none'; error: string | null },
  search?: { found: unknown; readError: string | null } | null
): string | null {
  if (page.source === 'none' || page.source === 'stale') return `página del llamado: ${page.error ?? 'sin respuesta'}`
  if (search && !search.found && search.readError) return `documento ${search.readError}`
  return null
}

export interface FollowUpOpportunity {
  tenderId: string
  status: OpportunityStatus
  closingDate: Date | null
  quoteLines: number
  requirementChecks: number
  source?: string
}

export interface FollowUpTenderState {
  awardStatus: string | null
  awardCheckedAt: Date | null
}

export interface DueTender {
  tenderId: string
  closing: Date
  reason: FollowUpReason
}

/**
 * The calls to check now: every call with an opportunity that needs follow-up
 * (any company), anchored to its latest known closing, filtered by
 * followUpDecision. `tenders` holds each call's shared award state;
 * `rssPublished` the latest publication of each call in today's feeds.
 */
export function dueFollowUps(
  opportunities: readonly FollowUpOpportunity[],
  tenders: ReadonlyMap<string, FollowUpTenderState>,
  rssPublished: ReadonlyMap<string, Date>,
  now: Date
): DueTender[] {
  const closings = new Map<string, (Date | null)[]>()
  for (const opp of opportunities) {
    if (!opp.tenderId || !opportunityNeedsFollowUp(opp)) continue
    const list = closings.get(opp.tenderId) ?? []
    list.push(opp.closingDate)
    closings.set(opp.tenderId, list)
  }
  const due: DueTender[] = []
  for (const [tenderId, list] of closings) {
    const closing = latestClosing(list)
    const state = tenders.get(tenderId)
    const decision = followUpDecision(
      {
        closing,
        awardStatus: state?.awardStatus ?? null,
        awardCheckedAt: state?.awardCheckedAt ?? null,
        rssPublishedAt: rssPublished.get(tenderId) ?? null,
      },
      now
    )
    if (decision.due && closing) due.push({ tenderId, closing, reason: decision.reason })
  }
  return due.sort((a, b) => a.tenderId.localeCompare(b.tenderId))
}
