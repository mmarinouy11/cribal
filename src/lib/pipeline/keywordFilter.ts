import type { NormalizedTender } from './normalizer'
import { compileTerms, findTerm } from '@/lib/text/keyword-match'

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
  // Item names + article codes for GENERIC tenders only (keyed by tenderId). The
  // caller omits non-generic tenders, so existing behavior is unchanged for them.
  itemsByTenderId?: Map<string, TenderItemsForMatch>
  // The company's catalog article ids chosen in onboarding; an item whose article
  // code is in this set counts as a keyword hit (generic tenders with items only).
  catalogArticleIds?: number[]
}

/**
 * Deterministic relevance filter driven ONLY by the company's own relevant
 * keywords. Cribal serves every industry, so there is no hardcoded base list:
 * when a company has no relevant keywords the filter is skipped entirely and all
 * items pass through to the AI classifier, which decides relevance from the
 * company profile.
 */
export function filterByKeywords(
  tenders: NormalizedTender[],
  relevantKeywords: string[],
  _additionalExcluded: string[],
  options: KeywordFilterOptions = {}
): KeywordFilterResult {
  const itemsByTenderId = options.itemsByTenderId ?? new Map<string, TenderItemsForMatch>()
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
    // For generic tenders the second pass stored the real items; widen the
    // haystack with their names so "etiquetas autoadhesivas" matches a tender
    // whose RSS text only said "artículos de almacenes". Non-generic tenders have
    // no entry here, so their matching is unchanged.
    const extra = itemsByTenderId.get(tender.tenderId)
    const itemText = extra ? ` ${extra.itemNames.join(' ')}` : ''
    let matches = findTerm(relevant, `${tender.title} ${tender.description}${itemText}`) !== null

    // An article code the company picked in its catalog counts as a keyword hit
    // (generic tenders with items only).
    if (!matches && extra && catalogArticleIds.size > 0) {
      matches = extra.articleCodes.some((code) => catalogArticleIds.has(code))
    }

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
