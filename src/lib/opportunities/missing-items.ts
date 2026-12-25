import type { Prisma } from '@prisma/client'
import { resolveOpportunityItems } from './resolve-items'

// MKT3c: opportunities that show no items although the call has them in ARCE.
// Until MKT3c the enrichment of a call whose detail page was already resolved
// (adjudicated, void…) skipped the items, so a closed call added by hand
// (OPP-MANUAL2) had none. Pure: which opportunities lack items, and which
// tenders to read from ARCE for them (`npm run opportunities:backfill-items`).

export interface MissingItemsRow {
  id: string
  companyId: string
  /** Bare ARCE id ("1387662"). */
  tenderId: string
  tenderItems: Prisma.JsonValue | null
}

/** Whether an opportunity shows no items: neither its own copy nor the shared row has any. */
export function lacksItems(own: Prisma.JsonValue | null, shared: Prisma.JsonValue | null): boolean {
  return resolveOpportunityItems(own, shared).length === 0
}

/**
 * The opportunities without items, grouped by tender (in first-seen order),
 * capped at `limit` tenders. Only ARCE ids (digits) are kept: a call loaded
 * from elsewhere has no call view to read.
 */
export function planMissingItems(
  rows: readonly MissingItemsRow[],
  sharedItems: ReadonlyMap<string, Prisma.JsonValue | null>,
  limit: number
): Map<string, MissingItemsRow[]> {
  const plan = new Map<string, MissingItemsRow[]>()
  for (const row of rows) {
    if (!/^\d+$/.test(row.tenderId)) continue
    if (!lacksItems(row.tenderItems, sharedItems.get(row.tenderId) ?? null)) continue
    const list = plan.get(row.tenderId)
    if (list) list.push(row)
    else if (plan.size < limit) plan.set(row.tenderId, [row])
  }
  return plan
}
