import { OpportunityStatus, type Opportunity, type Prisma } from '@prisma/client'
import { isClosingInPast, closingCutoffForNow } from '@/lib/dates'

// Single source of truth for what "active" means across the dashboard, lists and
// counters. An opportunity is active when it is not discarded/archived/not-a-fit
// AND its closing instant has not passed (a null closing date stays active). The
// closing comparison uses the Montevideo wall-clock convention (see dates.ts), so
// a tender closing later today is still active.

/** Statuses that make an opportunity inactive (hidden from active views/counts). */
export const INACTIVE_STATUSES: OpportunityStatus[] = [
  OpportunityStatus.DESCARTADA,
  OpportunityStatus.ARCHIVADA,
  OpportunityStatus.NO_FIT,
]

/** In-memory check: is this opportunity active at `now`? */
export function isOpportunityActive(
  opp: Pick<Opportunity, 'status' | 'closingDate'>,
  now: Date = new Date()
): boolean {
  if (INACTIVE_STATUSES.includes(opp.status)) return false
  return opp.closingDate === null || !isClosingInPast(opp.closingDate, now)
}

/**
 * Prisma `where` fragment for active opportunities: status not inactive and the
 * closing date either null or not yet past (closingCutoffForNow is the DB-level
 * equivalent of !isClosingInPast). Spread alongside other conditions, e.g. the
 * company/source filter.
 */
export function activeOpportunityWhere(now: Date = new Date()): Prisma.OpportunityWhereInput {
  return {
    status: { notIn: INACTIVE_STATUSES },
    OR: [{ closingDate: null }, { closingDate: { gte: closingCutoffForNow(now) } }],
  }
}
