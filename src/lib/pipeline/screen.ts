import type { NormalizedTender } from './normalizer'
import type { ClosedBeforeAiReason } from '../opportunities/closing-evidence'
import { splitClosed, type ClosingFacts } from './closed-filter'
import { filterExclusions } from './exclusionFilter'
import { filterByKeywords } from './keywordFilter'
import type { TenderMatchData } from './match-text'

// CRIBA2.3: the per-company screening order after the date filter —
// CLOSED → exclusions → keywords → (triage over the keyword-rejected) — shared
// by the pipeline and criba:replay. The stage gate and the pre-AI closed check
// (second barrier) follow in the pipeline. Pure apart from the filters' log lines.

export interface ScreenCompany {
  relevantKeywords: string[]
  excludedKeywords: string[]
  excludedProducts: string[]
  catalogArticleIds: number[]
}

export interface ScreenResult {
  /** Already closed per global_tenders / the RSS text (dropped first). */
  closed: { tender: NormalizedTender; reason: ClosedBeforeAiReason }[]
  /** Open but excluded (base list, the company's exclusions, products). */
  excluded: { tender: NormalizedTender; reason: string }[]
  keywordPassed: NormalizedTender[]
  keywordRejected: { tender: NormalizedTender; reason: string }[]
  /** Keyword-rejected, open, not excluded and not already known: what the triage sees. */
  triageEligible: NormalizedTender[]
}

export function screenTenders(input: {
  tenders: NormalizedTender[]
  company: ScreenCompany
  closingFacts: ReadonlyMap<string, ClosingFacts>
  matchData: Map<string, TenderMatchData>
  /** opportunityIds the company already has (never worth a triage slot). */
  knownOpportunityIds?: ReadonlySet<string>
  now: Date
}): ScreenResult {
  const { tenders, company, closingFacts, matchData, now } = input
  const { open, closed } = splitClosed(tenders, closingFacts, now)
  const exclusions = filterExclusions(open, company.excludedProducts, company.relevantKeywords, matchData, company.excludedKeywords)
  const keywords = filterByKeywords(exclusions.passed, company.relevantKeywords, company.excludedKeywords, {
    itemsByTenderId: matchData,
    catalogArticleIds: company.catalogArticleIds,
  })
  const known = input.knownOpportunityIds ?? new Set<string>()
  return {
    closed,
    excluded: exclusions.rejected,
    keywordPassed: keywords.passed,
    keywordRejected: keywords.rejected,
    triageEligible: keywords.rejected.map((r) => r.tender).filter((t) => !known.has(t.opportunityId)),
  }
}
