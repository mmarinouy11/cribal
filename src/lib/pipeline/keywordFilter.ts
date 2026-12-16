import type { NormalizedTender } from './normalizer'
import { compileTerms, type MatchTerm } from '@/lib/text/keyword-match'
import { findTermIn, tenderMatchText, type TenderMatchData } from './match-text'

export interface KeywordFilterResult {
  passed: NormalizedTender[]
  rejected: { tender: NormalizedTender; reason: string }[]
}

/** Detail items of a generic tender, used to widen the keyword haystack. */
export interface TenderItemsForMatch {
  itemNames: string[]
  articleCodes: string[]
}

export interface KeywordFilterOptions {
  // What the shared ingestion stored for each tender (items, article codes,
  // object), keyed by tenderId. A tender without an entry is matched on its RSS
  // text alone.
  itemsByTenderId?: Map<string, TenderMatchData>
  // The company's catalog article ids chosen in onboarding; an item whose article
  // code is in this set counts as a keyword hit (tenders with items only).
  catalogArticleIds?: number[]
}

/** Why a tender passes the keyword filter: a term and where it was found, or a catalog article code. */
export type KeywordHit = { term: string; place: 'object' | 'item' } | { catalogCode: string }

/** The keyword hit of one tender (CRIBA2 matcher and match text), or null. Pure. */
export function keywordHit(
  tender: NormalizedTender,
  relevant: readonly MatchTerm[],
  extra: TenderMatchData | undefined,
  catalogArticleIds: ReadonlySet<string>
): KeywordHit | null {
  const found = findTermIn(relevant, tenderMatchText(tender, extra))
  if (found) return { term: found.term.term, place: found.place }
  const code = extra && catalogArticleIds.size > 0 ? extra.articleCodes.find((c) => catalogArticleIds.has(c)) : undefined
  return code ? { catalogCode: code } : null
}

/**
 * Deterministic relevance filter driven ONLY by the company's own relevant
 * keywords. Cribal serves every industry, so there is no hardcoded base list:
 * when a company has no relevant keywords the filter is skipped entirely and all
 * items pass through to the AI classifier, which decides relevance from the
 * company profile. The company's exclusions (`_additionalExcluded`) are applied
 * by filterExclusions, right after this filter (CRIBA2.1).
 */
export function filterByKeywords(
  tenders: NormalizedTender[],
  relevantKeywords: string[],
  _additionalExcluded: string[],
  options: KeywordFilterOptions = {}
): KeywordFilterResult {
  const itemsByTenderId = options.itemsByTenderId ?? new Map<string, TenderMatchData>()
  const catalogArticleIds = new Set((options.catalogArticleIds ?? []).map((id) => String(id)))
  // Token matching (CRIBA2): accent- and simple-plural-insensitive, whole words
  // only, phrases with only connector words between their terms — see
  // keyword-match.ts. "pan" no longer hits "Pando"; "desarrollo software" hits
  // "Desarrollo de software".
  const relevant = compileTerms(relevantKeywords)

  // No company keywords → do not filter; let the AI classifier decide.
  if (relevant.length === 0) {
    console.log(
      `[CRIBAL][KEYWORDS] Sin keywords de empresa — se omite el filtro (${tenders.length} items pasan a IA)`
    )
    return { passed: [...tenders], rejected: [] }
  }

  const passed: NormalizedTender[] = []
  const rejected: { tender: NormalizedTender; reason: string }[] = []

  for (const tender of tenders) {
    // CRIBA2: search the object (title without "Tipo N/AAAA - Organismo |
    // Unidad", the detail object, the RSS description) and each item name —
    // never the buyer or the procedure type (see match-text.ts).
    // An article code the company picked in its catalog also counts as a hit
    // (tenders with items only).
    const matches = keywordHit(tender, relevant, itemsByTenderId.get(tender.tenderId), catalogArticleIds) !== null

    if (matches) {
      passed.push(tender)
    } else {
      rejected.push({
        tender,
        reason: `Sin keywords relevantes: revisado ${relevant.length} términos`,
      })
    }
  }

  console.log(
    `[CRIBAL][KEYWORDS] ${tenders.length} → ${passed.length} items con keywords relevantes`
  )

  return { passed, rejected }
}
