import type { NormalizedTender } from '@/lib/pipeline/normalizer'
import type { TenderItemsForMatch } from '@/lib/pipeline/keywordFilter'
import { BASE_EXCLUSION_KEYWORDS, BROADER_SCOPE_SIGNALS, LICENSE_ONLY_SIGNALS } from '@/lib/pipeline/exclusionFilter'
import { isGenericText } from '@/lib/pipeline/generic-text'
import { normalizeForMatch, normalizeText } from '@/lib/text/normalize'

// The keyword and exclusion filters as they were before CRIBA2 (substring
// matching on title + RSS description, items only for generic tenders), kept
// ONLY so criba:replay can compare old and new on the same data. Pure.

/** The keyword that let the tender through before, "catálogo" for an article code, or null. */
export function legacyKeywordHit(
  tender: NormalizedTender,
  keywords: readonly string[],
  items: TenderItemsForMatch | undefined,
  catalogArticleIds: readonly number[]
): string | null {
  const relevant = keywords.map((k) => ({ term: k, norm: normalizeForMatch(k) })).filter((k) => k.norm)
  if (relevant.length === 0) return '(sin keywords: pasa todo)'
  const extra = items && isGenericText(tender.title, tender.description) ? items : undefined
  const itemText = extra ? ` ${extra.itemNames.join(' ')}` : ''
  const haystack = normalizeForMatch(`${tender.title} ${tender.description}${itemText}`)
  const hit = relevant.find((k) => haystack.includes(k.norm))
  if (hit) return hit.term
  const codes = new Set(catalogArticleIds.map(String))
  if (extra && codes.size > 0 && extra.articleCodes.some((c) => codes.has(c))) return 'catálogo'
  return null
}

/** The exclusion that dropped the tender before, or null. */
export function legacyExclusion(tender: NormalizedTender, excludedProducts: readonly string[], keywords: readonly string[]): string | null {
  const relevant = keywords.map(normalizeText).filter(Boolean)
  const base = BASE_EXCLUSION_KEYWORDS.map(normalizeText).filter((e) => !relevant.some((k) => k.includes(e)))
  const haystack = normalizeText(`${tender.title} ${tender.description}`)
  const matched = base.find((e) => haystack.includes(e))
  if (matched) return `Exclusión por palabra clave: "${matched}"`
  const product = excludedProducts.map(normalizeText).filter(Boolean).find((p) => haystack.includes(p))
  if (product) {
    const broader = BROADER_SCOPE_SIGNALS.some((s) => haystack.includes(normalizeText(s)))
    const licenseOnly = LICENSE_ONLY_SIGNALS.some((s) => haystack.includes(normalizeText(s)))
    if (licenseOnly && !broader) return `Producto excluido "${product}" solo en contexto de licencia/renovación`
  }
  return null
}
