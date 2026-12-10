// Which tenders `npm run fix:tender-items` re-parses, and which opportunities'
// copy of the items it rewrites. Pure (the script loads the rows).

export interface BackfillOpportunity {
  id: string
  /** Bare ARCE id ("1389707"). */
  tenderId: string
  /** Active today (open), per isOpportunityActive. */
  open: boolean
}

export interface BackfillOptions {
  /** IDS=…: only these tenders, whatever the state of their opportunities. */
  ids: string[] | null
  /** ALL=1: also global_tenders rows without characteristics, and every opportunity of each tender. */
  all: boolean
  /** ONLY_OPEN (default true): select tenders by their open opportunities. */
  onlyOpen: boolean
  limit: number
}

export interface BackfillPlan {
  /** Tenders to re-parse, in order, capped by `limit`. */
  tenderIds: string[]
  /** Per tender, the opportunities whose tenderItems are rewritten. */
  targets: Map<string, string[]>
}

/**
 * Default: tenders of open opportunities (ONLY_OPEN), and only those open
 * opportunities are rewritten. ALL=1 adds the global_tenders rows without
 * characteristics and rewrites EVERY opportunity of each processed tender, in
 * any state (closed ones too). IDS=… processes only those tenders and
 * rewrites all their opportunities, in any state.
 */
export function planTenderItemsBackfill(
  opportunities: readonly BackfillOpportunity[],
  bareGlobalIds: readonly string[],
  options: BackfillOptions
): BackfillPlan {
  const byTender = new Map<string, BackfillOpportunity[]>()
  for (const opp of opportunities) byTender.set(opp.tenderId, [...(byTender.get(opp.tenderId) ?? []), opp])

  const selected = options.ids
    ? opportunities.filter((o) => options.ids?.includes(o.tenderId))
    : opportunities.filter((o) => !options.onlyOpen || o.open)

  const order: string[] = []
  const add = (id: string) => {
    if (!order.includes(id)) order.push(id)
  }
  if (options.ids) options.ids.forEach(add)
  else {
    selected.forEach((o) => add(o.tenderId))
    if (options.all) bareGlobalIds.forEach(add)
  }
  const tenderIds = order.slice(0, options.limit)

  const everyState = Boolean(options.ids) || options.all
  const targets = new Map<string, string[]>()
  for (const tenderId of tenderIds) {
    const opps = everyState ? byTender.get(tenderId) ?? [] : selected.filter((o) => o.tenderId === tenderId)
    targets.set(
      tenderId,
      opps.map((o) => o.id)
    )
  }
  return { tenderIds, targets }
}

/** "1389707, 1383180" → ["1389707", "1383180"]; empty → null. */
export function parseIdsEnv(value: string | undefined): string[] | null {
  const ids = (value ?? '')
    .split(',')
    .map((s) => s.trim().replace(/^arce\|/, ''))
    .filter(Boolean)
  return ids.length > 0 ? [...new Set(ids)] : null
}
