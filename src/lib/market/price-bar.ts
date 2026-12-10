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
  /** Lowest / highest market price (without outliers). */
  min: number
  max: number
  /**
   * The drawn scale: min–max, extended (with a small margin) to include "Tu
   * precio" when it falls outside, so its mark never sticks to an edge.
   */
  scaleMin: number
  scaleMax: number
  /** Where min–max sits on the (possibly extended) scale. */
  range: { lowPct: number; highPct: number }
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

/** Extra room, as a share of the extended span, beyond a "Tu precio" outside min–max. */
export const SCALE_MARGIN = 0.05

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
  const mine = typeof yourPrice === 'number' && Number.isFinite(yourPrice) && yourPrice > 0 ? yourPrice : null
  const outside: 'below' | 'above' | null = mine === null ? null : mine < min ? 'below' : mine > max ? 'above' : null
  const margin = mine === null || outside === null ? 0 : (Math.max(max, mine) - Math.min(min, mine)) * SCALE_MARGIN
  const scaleMin = outside === 'below' && mine !== null ? mine - margin : min
  const scaleMax = outside === 'above' && mine !== null ? mine + margin : max
  const pct = (v: number) =>
    scaleMax === scaleMin ? 50 : Math.min(100, Math.max(0, ((v - scaleMin) / (scaleMax - scaleMin)) * 100))
  const withBand = prices.length >= 3
  const scale = { scaleMin, scaleMax, range: { lowPct: pct(min), highPct: pct(max) } }
  const your: PriceBarModel['yourPrice'] = mine === null ? null : { value: mine, pct: pct(mine), outside }

  if (!withBand) {
    return {
      currency: reference.currency,
      unit: reference.unit,
      min,
      max,
      ...scale,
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
    ...scale,
    band: { low, high, lowPct: pct(low), highPct: pct(high) },
    median: { value: reference.median, pct: pct(reference.median) },
    last: { value: reference.last.price, pct: pct(reference.last.price), date: reference.last.date },
    points: [],
    yourPrice: your,
  }
}
