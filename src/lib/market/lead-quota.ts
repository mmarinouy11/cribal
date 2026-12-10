// Which award pages a market analysis reads, shared fairly among ALL the
// article codes of the call (a convenio marco has ~30): round-robin, first up
// to FIRST_ROUND per code, then one more per code per round until PER_CODE or
// the total budget. Pure (the feeds are already read); unit-tested.

export interface AwardLead {
  tenderId: string
  url: string
  feedTitle: string
}

export interface CodeFeed {
  code: string
  /** The code's award feed, newest first. */
  leads: AwardLead[]
}

/** Awards per code at most. */
export const PER_CODE = 10
/** Awards every code gets (when its feed has them) before any code gets more. */
export const FIRST_ROUND = 3
/** Budget floor and per-code share: max(MIN_TOTAL, PER_CODE_SHARE × codes). */
export const MIN_TOTAL = 40
export const PER_CODE_SHARE = 4
/** Hard ceiling of the budget (MARKET_MAX_AWARDS overrides it). */
export const DEFAULT_MAX_TOTAL = 200

/** The award budget of an analysis: max(40, 4 × codes), never above the ceiling. */
export function awardBudget(codeCount: number, ceiling = DEFAULT_MAX_TOTAL): number {
  return Math.min(Math.max(MIN_TOTAL, PER_CODE_SHARE * codeCount), Math.max(1, ceiling))
}

/** The ceiling from MARKET_MAX_AWARDS (a positive integer), else DEFAULT_MAX_TOTAL. */
export function budgetCeiling(env: string | undefined = process.env.MARKET_MAX_AWARDS): number {
  const n = Number(env)
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_MAX_TOTAL
}

/**
 * The award pages to read, in reading order: round 1 gives every code its
 * newest award, round 2 the next one… up to FIRST_ROUND each, then the rounds
 * go on (one per code per round) until PER_CODE or `total`. Each award once,
 * never the opportunity's own tender; an award already taken for another code
 * is skipped (its lines serve every code anyway).
 */
export function pickLeads(
  feeds: readonly CodeFeed[],
  ownTenderId: string,
  opts: { perCode?: number; firstRound?: number; total?: number } = {}
): AwardLead[] {
  const perCode = opts.perCode ?? PER_CODE
  const firstRound = Math.min(opts.firstRound ?? FIRST_ROUND, perCode)
  const total = opts.total ?? awardBudget(feeds.length)
  const picked: AwardLead[] = []
  const seen = new Set<string>([ownTenderId])
  const cursor = feeds.map(() => 0)
  const count = feeds.map(() => 0)

  /** The next new award of feed `f`, if any. */
  const takeOne = (f: number): boolean => {
    const leads = feeds[f].leads
    while (cursor[f] < leads.length) {
      const lead = leads[cursor[f]++]
      if (seen.has(lead.tenderId)) continue
      seen.add(lead.tenderId)
      picked.push(lead)
      count[f]++
      return true
    }
    return false
  }

  const round = (cap: number): boolean => {
    let progressed = false
    for (let f = 0; f < feeds.length; f++) {
      if (picked.length >= total) return false
      if (count[f] < cap && takeOne(f)) progressed = true
    }
    return progressed
  }

  for (let r = 0; r < firstRound && picked.length < total; r++) round(firstRound)
  while (picked.length < total && round(perCode)) {
    // one more award per code per round
  }
  return picked
}

/** Per code: awards in its feed (own tender excluded) and how many of them were read. */
export interface CodeCoverage {
  feed: number
  analysed: number
  /** ARCE's feed could not be read (network / ARCE down): unknown, not empty. */
  feedError?: boolean
}

/** Coverage of every code by the picked awards (an award shared by codes counts for each). */
export function codeCoverage(
  feeds: readonly CodeFeed[],
  ownTenderId: string,
  analysedIds: ReadonlySet<string>
): Record<string, CodeCoverage> {
  const out: Record<string, CodeCoverage> = {}
  for (const feed of feeds) {
    const ids = new Set(feed.leads.map((l) => l.tenderId).filter((id) => id !== ownTenderId))
    out[feed.code] = { feed: ids.size, analysed: [...ids].filter((id) => analysedIds.has(id)).length }
  }
  return out
}

/** Codes whose picked awards were all read ("18 de 31 artículos"). */
export function codesDone(
  feeds: readonly CodeFeed[],
  picked: readonly AwardLead[],
  doneIds: ReadonlySet<string>
): number {
  const pickedIds = new Set(picked.map((l) => l.tenderId))
  return feeds.filter((feed) => feed.leads.every((l) => !pickedIds.has(l.tenderId) || doneIds.has(l.tenderId))).length
}

/** Distinct awards across the feeds (own tender excluded): "de Y disponibles". */
export function availableAwards(feeds: readonly CodeFeed[], ownTenderId: string): number {
  const ids = new Set(feeds.flatMap((f) => f.leads.map((l) => l.tenderId)))
  ids.delete(ownTenderId)
  return ids.size
}
