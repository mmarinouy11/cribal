import type { ItemMarket, MarketDocV2 } from './analysis-doc'

// What the Mercado tab tells about an item WITHOUT comparable prices, from the
// per-code coverage of the analysis (document v3): ARCE has no awards for the
// article, or it has some that did not fit in this analysis, or the analysed
// ones do not meet the item's conditions. Pure, unit-tested.

export type ItemCoverageMessage =
  /** Comparable prices: nothing to explain. */
  | { kind: 'ok' }
  /** ARCE's feed for the article is empty. */
  | { kind: 'feed-empty' }
  /** The feed could not be read: offer "Analizar este artículo" to retry. */
  | { kind: 'feed-error' }
  /** The feed has `available` awards, none analysed (quota): offer "Analizar este artículo". */
  | { kind: 'not-analysed'; available: number }
  /** `analysed` awards were read and none meets the item's conditions. */
  | { kind: 'none-meet'; analysed: number }
  /** A version 2 document (no coverage): the old generic message. */
  | { kind: 'unknown' }

export function itemCoverageMessage(market: ItemMarket, doc: Pick<MarketDocV2, 'codes'>): ItemCoverageMessage {
  if (market.exact.length > 0) return { kind: 'ok' }
  const code = market.item.articleCode
  const coverage = code ? doc.codes?.[code] : undefined
  if (!coverage) return { kind: 'unknown' }
  if (coverage.feedError) return { kind: 'feed-error' }
  if (coverage.feed === 0) return { kind: 'feed-empty' }
  if (coverage.analysed === 0) return { kind: 'not-analysed', available: coverage.feed }
  return { kind: 'none-meet', analysed: coverage.analysed }
}

export function itemCoverageText(message: ItemCoverageMessage): string | null {
  switch (message.kind) {
    case 'ok':
      return null
    case 'feed-empty':
      return 'ARCE no tiene adjudicaciones recientes de este artículo.'
    case 'feed-error':
      return 'No pudimos leer las adjudicaciones de este artículo en ARCE.'
    case 'not-analysed':
      return message.available === 1
        ? 'Hay 1 adjudicación de este artículo que no entró en este análisis.'
        : `Hay ${message.available} adjudicaciones de este artículo que no entraron en este análisis.`
    case 'none-meet':
      return message.analysed === 1
        ? 'La adjudicación analizada no cumple las condiciones de este ítem.'
        : `Ninguna de las ${message.analysed} adjudicaciones analizadas cumple las condiciones de este ítem.`
    case 'unknown':
      return 'No encontramos adjudicaciones recientes de este artículo.'
  }
}

/**
 * The top line: "X adjudicaciones analizadas de Y disponibles · Z artículos sin
 * datos" (v3); "X adjudicaciones recientes analizadas" for version 2 documents.
 */
export function analysisSummaryLine(doc: Pick<MarketDocV2, 'awardsAnalysed' | 'codes' | 'awardsAvailable'>): string {
  const analysed = doc.awardsAnalysed
  if (!doc.codes || doc.awardsAvailable === undefined) return `${analysed} adjudicaciones recientes analizadas`
  const withoutData = Object.values(doc.codes).filter((c) => c.analysed === 0).length
  const parts = [`${analysed} ${analysed === 1 ? 'adjudicación analizada' : 'adjudicaciones analizadas'} de ${doc.awardsAvailable} disponibles`]
  if (withoutData > 0) parts.push(`${withoutData} ${withoutData === 1 ? 'artículo sin datos' : 'artículos sin datos'}`)
  return parts.join(' · ')
}
