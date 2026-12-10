import { splitQuantityUnit, type TenderItem } from '@/lib/scraper/arce-parser'
import { normalizeUnit, withoutOutliers, type ReferenceStats } from '@/lib/market/award-matching'
import { refineItemMarket, type ItemMarket } from '@/lib/market/analysis-doc'
import { percentile } from '@/lib/market/price-bar'

// "Mi cotización" (MKT2): the company's own price per tender item compared with
// the market reference. Pure (no Prisma), unit-tested. Prices are unit prices
// WITHOUT IVA, like the ARCE references. There is no exchange rate: a quote in
// another currency than its reference is simply "not comparable".

export const QUOTE_CURRENCIES = ['UYU', 'USD'] as const
export type QuoteCurrency = (typeof QUOTE_CURRENCIES)[number]
export const IVA_RATES = [22, 10, 0] as const
export type IvaRate = (typeof IVA_RATES)[number]

export const IVA_LABEL: Record<IvaRate, string> = { 22: '22 %', 10: '10 %', 0: 'Exento' }

export function isQuoteCurrency(value: unknown): value is QuoteCurrency {
  return typeof value === 'string' && (QUOTE_CURRENCIES as readonly string[]).includes(value)
}

export function isIvaRate(value: unknown): value is IvaRate {
  return typeof value === 'number' && (IVA_RATES as readonly number[]).includes(value)
}

/**
 * A price typed by a person: "19.605,90", "19605,9", "19605.90", "$ 19.605" →
 * 19605.9 (dot = thousands when followed by groups of three digits, otherwise
 * decimal). Null for empty text, text, negatives and zero.
 */
export function parseUyAmount(text: string): number | null {
  const t = text.replace(/\s|\$|UYU|USD|U\$S/gi, '')
  if (!t || !/^\d[\d.,]*$/.test(t)) return null
  let normal: string
  if (t.includes(',')) {
    // Comma = decimal separator; dots are thousands separators.
    if ((t.match(/,/g) ?? []).length > 1) return null
    const [int, dec] = t.split(',')
    if (!/^\d{1,3}(\.\d{3})*$|^\d+$/.test(int) || !/^\d{1,4}$/.test(dec)) return null
    normal = `${int.replace(/\./g, '')}.${dec}`
  } else if (/^\d{1,3}(\.\d{3})+$/.test(t)) {
    normal = t.replace(/\./g, '') // "19.605" / "1.234.567": thousands
  } else if (/^\d+(\.\d{1,4})?$/.test(t)) {
    normal = t // "19605.90": decimal point
  } else {
    return null
  }
  const value = Number(normal)
  return Number.isFinite(value) && value > 0 ? value : null
}

/** The reference a quote is compared with: median and the usual range. */
export interface QuoteReference {
  currency: string
  unit: string
  median: number
  n: number
  /** P25–P75 with 3+ prices; min–max with 1–2 prices. */
  low: number
  high: number
  /** True when low/high are P25–P75 ("rango habitual"). */
  usualRange: boolean
}

/** Cents, robust to binary noise on half cents (18.262,995 → 18.263,00). */
function roundCents(n: number): number {
  return Math.round(n * 100 + 1e-6) / 100
}

/** The item's reference without outliers, with its usual range (null without prices). */
export function quoteReferenceOf(market: ItemMarket | null | undefined): QuoteReference | null {
  if (!market) return null
  const refined = refineItemMarket(market)
  const ref: ReferenceStats | null = refined.reference
  if (!ref) return null
  const prices = withoutOutliers(refined.exact)
    .kept.filter((l) => l.currency === ref.currency && normalizeUnit(l.unit) === normalizeUnit(ref.unit))
    .map((l) => l.unitPriceNoTax)
    .filter((p): p is number => p !== null)
    .sort((a, b) => a - b)
  const usualRange = prices.length >= 3
  return {
    currency: ref.currency,
    unit: ref.unit,
    median: ref.median,
    n: ref.n,
    low: usualRange ? roundCents(percentile(prices, 25)) : ref.min,
    high: usualRange ? roundCents(percentile(prices, 75)) : ref.max,
    usualRange,
  }
}

export type QuotePosition = 'below' | 'within' | 'above'

export interface QuoteComparison {
  comparable: boolean
  /** Why it is not comparable (null when comparable). */
  reason: 'no-price' | 'no-reference' | 'currency' | null
  /** (price − median) / median × 100. */
  pctVsMedian: number | null
  position: QuotePosition | null
}

/** A quoted unit price against the item's reference (same currency only). */
export function quoteVsReference(
  price: number | null,
  currency: string,
  reference: QuoteReference | null
): QuoteComparison {
  const none = (reason: QuoteComparison['reason']): QuoteComparison => ({
    comparable: false,
    reason,
    pctVsMedian: null,
    position: null,
  })
  if (price === null || !(price > 0)) return none('no-price')
  if (!reference) return none('no-reference')
  if (reference.currency !== currency) return none('currency')
  const position: QuotePosition = price < reference.low ? 'below' : price > reference.high ? 'above' : 'within'
  return { comparable: true, reason: null, pctVsMedian: ((price - reference.median) / reference.median) * 100, position }
}

/**
 * The numeric quantity of a tender item ("7,00 UNIDAD" → 7); null when the call
 * publishes none — a "convenio marco" has no fixed quantities: only the unit
 * price is quoted and there is no subtotal.
 */
export function itemQuantity(item: Pick<TenderItem, 'quantity'>): number | null {
  const value = item.quantity ? splitQuantityUnit(item.quantity).quantity : null
  return value !== null && value > 0 ? value : null
}

export interface QuoteLineValues {
  itemNumber: number
  unitPrice: number | null
  currency: string
  ivaRate: number
}

export interface CurrencyTotals {
  currency: string
  subtotal: number
  iva: number
  total: number
}

export interface QuoteTotals {
  /** Items with a unit price / items of the call. */
  quoted: number
  items: number
  /** Items of the call with a quantity (0 = convenio marco: no totals at all). */
  itemsWithQuantity: number
  /** Priced items left out of the totals because they have no quantity. */
  quotedWithoutQuantity: number
  /** Per currency, over the priced items WITH quantity only; UYU first. */
  byCurrency: CurrencyTotals[]
  /** Quote vs. "total a mediana" over the comparable items with quantity (null when none). */
  vsMedian: { quoted: number; atMedian: number; pct: number; itemsCompared: number; currency: string } | null
  /** Simple average of the % vs median of every comparable priced item (with or without quantity). */
  avgVsMedian: { pct: number; itemsCompared: number } | null
}

const cents = (n: number) => Math.round(n * 100) / 100

/**
 * Totals of a quote: per currency, subtotal without IVA, IVA and total; and the
 * quote against the "total a mediana" of the items whose reference is in the
 * same currency (one currency only: the one with most comparable items). The
 * quantity always comes from the tender item; items without one (convenio
 * marco) never enter a total — for them `avgVsMedian` is the aggregate.
 */
export function quoteTotals(
  lines: readonly QuoteLineValues[],
  items: readonly TenderItem[],
  references: ReadonlyMap<number, QuoteReference | null> = new Map()
): QuoteTotals {
  const itemByNumber = new Map(items.map((i) => [i.itemNumber, i]))
  const sums = new Map<string, { subtotal: number; iva: number }>()
  const compared = new Map<string, { quoted: number; atMedian: number; n: number }>()
  const pcts: number[] = []
  let quoted = 0
  let quotedWithoutQuantity = 0

  for (const line of lines) {
    const item = itemByNumber.get(line.itemNumber)
    if (!item || line.unitPrice === null || !(line.unitPrice > 0)) continue
    quoted++
    const ref = references.get(line.itemNumber) ?? null
    const cmp = quoteVsReference(line.unitPrice, line.currency, ref)
    if (cmp.comparable && cmp.pctVsMedian !== null) pcts.push(cmp.pctVsMedian)

    const qty = itemQuantity(item)
    if (qty === null) {
      quotedWithoutQuantity++
      continue
    }
    const subtotal = line.unitPrice * qty
    const sum = sums.get(line.currency) ?? { subtotal: 0, iva: 0 }
    sum.subtotal += subtotal
    sum.iva += (subtotal * line.ivaRate) / 100
    sums.set(line.currency, sum)

    if (cmp.comparable && ref) {
      const c = compared.get(line.currency) ?? { quoted: 0, atMedian: 0, n: 0 }
      c.quoted += subtotal
      c.atMedian += ref.median * qty
      c.n++
      compared.set(line.currency, c)
    }
  }

  const byCurrency = [...sums.entries()]
    .sort(([a], [b]) => (a === 'UYU' ? -1 : b === 'UYU' ? 1 : a.localeCompare(b)))
    .map(([currency, s]) => ({
      currency,
      subtotal: cents(s.subtotal),
      iva: cents(s.iva),
      total: cents(s.subtotal + s.iva),
    }))

  const best = [...compared.entries()].sort(([a, x], [b, y]) => y.n - x.n || (a === 'UYU' ? -1 : b === 'UYU' ? 1 : 0))[0]
  const vsMedian = best
    ? {
        currency: best[0],
        quoted: cents(best[1].quoted),
        atMedian: cents(best[1].atMedian),
        pct: ((best[1].quoted - best[1].atMedian) / best[1].atMedian) * 100,
        itemsCompared: best[1].n,
      }
    : null
  const avgVsMedian = pcts.length ? { pct: pcts.reduce((a, b) => a + b, 0) / pcts.length, itemsCompared: pcts.length } : null

  return {
    quoted,
    items: items.length,
    itemsWithQuantity: items.filter((i) => itemQuantity(i) !== null).length,
    quotedWithoutQuantity,
    byCurrency,
    vsMedian,
    avgVsMedian,
  }
}

/** The default currency of a quote line: the item's own ("Moneda: Dólares…"), UYU otherwise. */
export function defaultQuoteCurrency(item: Pick<TenderItem, 'currency'>): QuoteCurrency {
  return isQuoteCurrency(item.currency) ? item.currency : 'UYU'
}

/** "−3,1 %" / "+12,0 %" (typographic minus). */
export function formatPct(pct: number): string {
  const abs = Math.abs(pct).toLocaleString('es-UY', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
  if (abs === '0,0') return '0,0 %'
  return `${pct < 0 ? '−' : '+'}${abs} %`
}

export const POSITION_LABEL: Record<QuotePosition, string> = {
  below: 'Debajo del rango habitual',
  within: 'Dentro del rango habitual',
  above: 'Arriba del rango habitual',
}
