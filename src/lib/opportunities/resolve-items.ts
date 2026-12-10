import type { Prisma } from '@prisma/client'
import type { TenderItem } from '@/lib/scraper/arce-parser'

// The items of an opportunity, with global_tenders as the source of truth for
// their characteristics. The opportunity keeps its own copy of the items
// (written at enrichment), but the shared row is re-parsed by every company's
// enrichment and by `npm run fix:tender-items`, so a copy written before the
// characteristics were parsed — e.g. a closed opportunity — is completed from
// it. Pure; loadOpportunityItems (load-items.ts) reads the shared row.

/** The TenderItem objects of a tenderItems JSON value ([] for anything else). */
export function tenderItemsFromJson(value: Prisma.JsonValue | null | undefined): TenderItem[] {
  if (!Array.isArray(value)) return []
  return value.filter(
    (item) => typeof item === 'object' && item !== null && !Array.isArray(item)
  ) as unknown as TenderItem[]
}

function hasCharacteristics(item: TenderItem | undefined): boolean {
  return Object.keys(item?.characteristics ?? {}).length > 0
}

/**
 * The opportunity's items, each completed from the shared row's item with the
 * same itemNumber — and only when the article code matches too (a different
 * code means the rows do not describe the same item: left as is):
 *  - characteristics, when the opportunity's are missing or empty;
 *  - currency, when missing.
 * An opportunity without items takes the shared row's items.
 */
export function resolveOpportunityItems(
  opportunityItems: Prisma.JsonValue | null | undefined,
  globalItems: Prisma.JsonValue | null | undefined
): TenderItem[] {
  const own = tenderItemsFromJson(opportunityItems)
  const shared = tenderItemsFromJson(globalItems)
  if (own.length === 0) return shared
  const byNumber = new Map(shared.map((item) => [item.itemNumber, item]))
  return own.map((item) => {
    const global = byNumber.get(item.itemNumber)
    if (!global || (global.articleCode ?? null) !== (item.articleCode ?? null)) return item
    const completed: TenderItem = { ...item }
    if (!hasCharacteristics(item) && hasCharacteristics(global)) completed.characteristics = global.characteristics
    if (!item.currency && global.currency) completed.currency = global.currency
    return completed
  })
}
