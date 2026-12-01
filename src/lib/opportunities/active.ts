import { OpportunityStatus, type Opportunity, type Prisma } from '@prisma/client'
import { isClosingInPast, closingCutoffForNow, addDays } from '@/lib/dates'

// Single source of truth for the opportunity status lifecycle at READ time. The
// "closed" state is computed (effectiveStatus), never written by a cron: a tender
// whose closing instant has passed shows as CERRADA, and extending the closing date
// (prórroga) reopens it automatically. OFERTADA never auto-closes (waiting for the
// result). The closing comparison uses the Montevideo wall-clock convention
// (dates.ts), so a tender closing later today is still open.

/** Stored statuses that auto-close once their closing instant passes. */
export const AUTO_CLOSING_STATUSES: OpportunityStatus[] = [
  OpportunityStatus.NUEVA,
  OpportunityStatus.PROCESANDO,
  OpportunityStatus.PENDIENTE_RESPUESTA,
]

/** Effective (active, non-closed) statuses. */
export const ACTIVE_STATUSES: OpportunityStatus[] = [
  OpportunityStatus.NUEVA,
  OpportunityStatus.PROCESANDO,
  OpportunityStatus.PENDIENTE_RESPUESTA,
  OpportunityStatus.OFERTADA,
]

// Stored statuses hidden from "recent"/timeline lists: dismissed, or explicitly
// closed (stored CERRADA, e.g. a registered result or the old ARCHIVADA). An
// auto-closing status with a past closing is NOT hidden here — it still shows with
// the "Cerrada" badge.
export const HIDDEN_STORED_STATUSES: OpportunityStatus[] = [
  OpportunityStatus.DESESTIMADA,
  OpportunityStatus.CERRADA,
]

// Statuses still "open for a decision", used for "Cierran esta semana" / urgency.
// Now includes PENDIENTE_RESPUESTA (CONTACTADA was wrongly excluded before).
export const OPEN_STATUSES: OpportunityStatus[] = [
  OpportunityStatus.NUEVA,
  OpportunityStatus.PROCESANDO,
  OpportunityStatus.PENDIENTE_RESPUESTA,
]

/**
 * The status to show/act on, computed at read time: an auto-closing status whose
 * closing instant has passed becomes CERRADA (outcome stays null). Everything else
 * returns the stored status.
 */
export function effectiveStatus(
  opp: Pick<Opportunity, 'status' | 'closingDate'>,
  now: Date = new Date()
): OpportunityStatus {
  if (
    AUTO_CLOSING_STATUSES.includes(opp.status) &&
    opp.closingDate !== null &&
    isClosingInPast(opp.closingDate, now)
  ) {
    return OpportunityStatus.CERRADA
  }
  return opp.status
}

/**
 * Whether an opportunity's closing is known and already past — the condition for
 * the muted "Cerrada" badge and the "Cierra" cell. Date-only (independent of
 * status); use effectiveStatus === CERRADA for "closed as a state".
 */
export function isOpportunityClosed(closingDate: Date | null, now: Date = new Date()): boolean {
  return closingDate !== null && isClosingInPast(closingDate, now)
}

/** In-memory check: is this opportunity active at `now` (effective status active)? */
export function isOpportunityActive(
  opp: Pick<Opportunity, 'status' | 'closingDate'>,
  now: Date = new Date()
): boolean {
  return ACTIVE_STATUSES.includes(effectiveStatus(opp, now))
}

/**
 * Prisma `where` for active opportunities, mirroring isOpportunityActive: OFERTADA
 * always, or an auto-closing status whose closing is null or not yet past
 * (closingCutoffForNow is the DB-level equivalent of !isClosingInPast).
 */
export function activeOpportunityWhere(now: Date = new Date()): Prisma.OpportunityWhereInput {
  return {
    OR: [
      { status: OpportunityStatus.OFERTADA },
      {
        status: { in: AUTO_CLOSING_STATUSES },
        OR: [{ closingDate: null }, { closingDate: { gte: closingCutoffForNow(now) } }],
      },
    ],
  }
}

/**
 * Prisma `where` for closed opportunities: stored CERRADA, or an auto-closing
 * status whose closing instant has passed (closingDate < cutoff, which also
 * excludes null).
 */
export function closedOpportunityWhere(now: Date = new Date()): Prisma.OpportunityWhereInput {
  return {
    OR: [
      { status: OpportunityStatus.CERRADA },
      { status: { in: AUTO_CLOSING_STATUSES }, closingDate: { lt: closingCutoffForNow(now) } },
    ],
  }
}

/** Prisma `where` for dismissed opportunities. */
export function dismissedOpportunityWhere(): Prisma.OpportunityWhereInput {
  return { status: OpportunityStatus.DESESTIMADA }
}

const CLOSING_THIS_WEEK_DAYS = 7

/**
 * Prisma `where` for "closing this week": open opportunities whose closing is
 * between now (not already past, Montevideo convention) and 7 days ahead.
 */
export function closingThisWeekWhere(now: Date = new Date()): Prisma.OpportunityWhereInput {
  return {
    status: { in: OPEN_STATUSES },
    closingDate: { gte: closingCutoffForNow(now), lte: addDays(now, CLOSING_THIS_WEEK_DAYS) },
  }
}
