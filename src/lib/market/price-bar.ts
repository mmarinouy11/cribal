import { normalizeUnit, type MarketLine, type ReferenceStats } from './award-matching'

// The per-item price bar of the Mercado tab (replaces the aggregated "Inteligencia
// de precios" card). Pure: positions are percentages of the bar.
//
//  scale  min–max of the block's prices WITHOUT outliers;
//  band   25th–75th percentile ("Rango habitual"), only with 3+ prices;
//  marks  median (strong) and last adjudication (small), with 3+ prices;
//         with 1–2 prices only their points are drawn.

export interface BarMark {
  value: number
  /** 0–100 along the bar. */
  pct: number
  date?: string | null
}

export interface PriceBarModel {
  currency: string
  unit: string
  min: number
  max: number
  band: { low: number; high: number; lowPct: number; highPct: number } | null
  median: BarMark | null
  last: BarMark | null
  /** Individual prices, drawn only when there is no band (1–2 prices). */
  points: BarMark[]
  /** "Tu precio" (MKT2): positioned, clamped to the bar, when given. */
  yourPrice: (BarMark & { outside: 'below' | 'above' | null }) | null
}

/** Linear-interpolated percentile of sorted values. */
export function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0
  const idx = (p / 100) * (sorted.length - 1)
  const lo = Math.floor(idx)
  const hi = Math.ceil(idx)
  return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo)
}

const round2 = (n: number) => Math.round(n * 100) / 100

/**
 * The bar for an item block: `kept` are the exact lines without outliers and
 * `reference` the stats computed from them (its unit + currency decide which
 * prices are drawn). Null when there is no price to draw.
 */
export function priceBarModel(
  kept: readonly MarketLine[],
  reference: ReferenceStats | null,
  yourPrice?: number | null
): PriceBarModel | null {
  if (!reference) return null
  const lines = kept.filter(
    (l) =>
      l.kind === 'article' &&
      l.unitPriceNoTax !== null &&
      l.currency === reference.currency &&
      (normalizeUnit(l.unit) ?? 'SIN UNIDAD') === reference.unit
  )
  if (lines.length === 0) return null
  const prices = lines.map((l) => l.unitPriceNoTax as number).sort((a, b) => a - b)
  const min = prices[0]
  const max = prices[prices.length - 1]
  const pct = (v: number) => (max === min ? 50 : Math.min(100, Math.max(0, ((v - min) / (max - min)) * 100)))
  const withBand = prices.length >= 3

  let your: PriceBarModel['yourPrice'] = null
  if (typeof yourPrice === 'number' && Number.isFinite(yourPrice)) {
    your = { value: yourPrice, pct: pct(yourPrice), outside: yourPrice < min ? 'below' : yourPrice > max ? 'above' : null }
  }

  if (!withBand) {
    return {
      currency: reference.currency,
      unit: reference.unit,
      min,
      max,
      band: null,
      median: null,
      last: null,
      points: lines.map((l) => ({ value: l.unitPriceNoTax as number, pct: pct(l.unitPriceNoTax as number), date: l.date })),
      yourPrice: your,
    }
  }
  const low = round2(percentile(prices, 25))
  const high = round2(percentile(prices, 75))
  return {
    currency: reference.currency,
    unit: reference.unit,
    min,
    max,
    band: { low, high, lowPct: pct(low), highPct: pct(high) },
    median: { value: reference.median, pct: pct(reference.median) },
    last: { value: reference.last.price, pct: pct(reference.last.price), date: reference.last.date },
    points: [],
    yourPrice: your,
  }
}
