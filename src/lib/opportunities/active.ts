import { OpportunityStatus, type Opportunity, type Prisma } from '@prisma/client'
import { isClosingInPast, closingCutoffForNow, addDays } from '@/lib/dates'

// Single source of truth for what "active" means across the dashboard, lists and
// counters. An opportunity is active when it is not discarded/archived/not-a-fit
// and either the user is working it or its closing instant has not passed. The
// closing comparison uses the Montevideo wall-clock convention (see dates.ts), so
// a tender closing later today is still active.

/** Statuses that make an opportunity inactive (hidden from active views/counts). */
export const INACTIVE_STATUSES: OpportunityStatus[] = [
  OpportunityStatus.DESCARTADA,
  OpportunityStatus.ARCHIVADA,
  OpportunityStatus.NO_FIT,
]

// Statuses where the user is actively working the opportunity ("en seguimiento").
// These stay active past the closing date — until the user archives them or sets a
// result — so a tender being prepared/offered does not vanish from the board the
// moment it closes. Only an unreviewed NUEVA drops out of "active" once its closing
// passes.
export const WORKING_STATUSES: OpportunityStatus[] = [
  OpportunityStatus.REVISANDO,
  OpportunityStatus.RELEVANTE,
  OpportunityStatus.CONTACTADA,
  OpportunityStatus.OFERTADA,
]

/**
 * Whether an opportunity's closing is known and already past — the condition for
 * the muted "Cerrada" badge in listings. False when the closing date is null
 * (unknown). Independent of status, so it also marks worked statuses that closed.
 */
export function isOpportunityClosed(closingDate: Date | null, now: Date = new Date()): boolean {
  return closingDate !== null && isClosingInPast(closingDate, now)
}

/** In-memory check: is this opportunity active at `now`? */
export function isOpportunityActive(
  opp: Pick<Opportunity, 'status' | 'closingDate'>,
  now: Date = new Date()
): boolean {
  if (INACTIVE_STATUSES.includes(opp.status)) return false
  // Opportunities being worked stay active regardless of the closing date.
  if (WORKING_STATUSES.includes(opp.status)) return true
  // Remaining case (NUEVA): active only until its closing passes.
  return opp.closingDate === null || !isClosingInPast(opp.closingDate, now)
}

/**
 * Prisma `where` fragment for active opportunities, mirroring isOpportunityActive:
 * a worked ("en seguimiento") opportunity regardless of closing, OR an unreviewed
 * NUEVA whose closing is null or not yet past (closingCutoffForNow is the DB-level
 * equivalent of !isClosingInPast). Spread alongside other conditions, e.g. the
 * company/source filter.
 */
export function activeOpportunityWhere(now: Date = new Date()): Prisma.OpportunityWhereInput {
  return {
    OR: [
      { status: { in: WORKING_STATUSES } },
      {
        status: OpportunityStatus.NUEVA,
        OR: [{ closingDate: null }, { closingDate: { gte: closingCutoffForNow(now) } }],
      },
    ],
  }
}

// Statuses still open for the user to act on — used for "Cierran esta semana".
// (CONTACTADA/OFERTADA are already being worked, not "pending a decision".)
export const OPEN_STATUSES: OpportunityStatus[] = [
  OpportunityStatus.NUEVA,
  OpportunityStatus.REVISANDO,
  OpportunityStatus.RELEVANTE,
]

const CLOSING_THIS_WEEK_DAYS = 7

/**
 * Prisma `where` fragment for "closing this week": open opportunities whose closing
 * is between now (not already past, Montevideo convention) and 7 days ahead. This
 * is query-expressible, so the dashboard card count and the ?cierranEstaSemana list
 * share the exact same rule and return the same set.
 */
export function closingThisWeekWhere(now: Date = new Date()): Prisma.OpportunityWhereInput {
  return {
    status: { in: OPEN_STATUSES },
    closingDate: { gte: closingCutoffForNow(now), lte: addDays(now, CLOSING_THIS_WEEK_DAYS) },
  }
}
