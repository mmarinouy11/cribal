import { formatPrice } from '@/lib/market/format'
import { fold } from './text'
import type { IvaRate, QuoteCurrency } from '@/lib/quote/quote'

// MKT3b: what the Propuesta tab ("Ofertas presentadas") and the Mercado tab
// show from the company's uploaded offers report. Pure, unit-tested; the rows
// come from lib/offer-report/load.ts. Prices are unit prices WITHOUT tax and
// are only compared within one currency (no exchange rate).

/** One stored offer, as plain values. */
export interface OfferLine {
  itemNumber: number
  articleCode: string | null
  itemTitle: string | null
  supplierName: string
  variation: string | null
  unitPriceNoTax: number | null
  currency: string | null
  quantity: string | null
  tax: string | null
  totalWithTax: number | null
  observation: string | null
  preference: string | null
  rankInItem: number | null
  isOwn: boolean
}

/** "PESOS URUGUAYOS" → "UYU" (the codes formatPrice knows); the text itself otherwise. */
export function currencyCode(currency: string | null): string | null {
  if (!currency) return null
  const f = fold(currency)
  if (f.includes('peso') && f.includes('urug')) return 'UYU'
  if (f.includes('dolar') || f === 'usd' || f === 'u$s') return 'USD'
  if (f.includes('euro')) return 'EUR'
  if (f.includes('indexada')) return 'UI'
  if (f.includes('reajustable')) return 'UR'
  return currency
}

/** The IVA rate an offer's "Impuesto" means (22 % by default). */
export function ivaRateOf(tax: string | null): IvaRate {
  const f = fold(tax ?? '')
  if (f.includes('minim')) return 10
  if (f.includes('exent') || f.includes('no gravad')) return 0
  return 22
}

/** "7.º de 9". */
export function positionLabel(rank: number, of: number): string {
  return `${rank}.º de ${of}`
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null
  const s = [...values].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

/** (a − b) / b in %, or null. */
export function pctDiff(a: number | null, b: number | null): number | null {
  return a === null || b === null || b === 0 ? null : ((a - b) / b) * 100
}

/** MKT3c: an offer below 30 % or above 300 % of the item's median is atypical. */
export const ATYPICAL_LOW = 0.3
export const ATYPICAL_HIGH = 3

/** Whether a unit price is atypical against the item's median (never without both). */
export function isAtypicalPrice(price: number | null, itemMedian: number | null): boolean {
  if (price === null || itemMedian === null || itemMedian <= 0) return false
  return price < itemMedian * ATYPICAL_LOW || price > itemMedian * ATYPICAL_HIGH
}

export interface ItemOfferSummary {
  itemNumber: number
  articleCode: string | null
  title: string | null
  /** Every offer of the item: by position (no price last), then as the report listed them. */
  offers: OfferLine[]
  /** The currency the comparison is made in (the company's offer's, or the most common one), as a code. */
  currency: string | null
  /** Offers with a price in that currency. */
  comparable: number
  /** The company's best offer in the item, if it offered. */
  own: OfferLine | null
  /** "7.º de 9", when the company offered with a price. */
  ownPosition: string | null
  /** The cheapest offer that is not atypical (MKT3c). */
  cheapest: { supplierName: string; price: number } | null
  /** Atypical offers (in the comparison currency), flagged in the list of offers. */
  atypical: OfferLine[]
  /** The atypical offers cheaper than `cheapest`, left out of it ("Se excluyó 1 oferta atípica…"). */
  excludedFromCheapest: OfferLine[]
  /** Over every offer of the comparison currency, atypical ones included. */
  median: number | null
  ownVsCheapestPct: number | null
  ownVsMedianPct: number | null
}

const byPosition = (a: OfferLine, b: OfferLine) => (a.rankInItem ?? Infinity) - (b.rankInItem ?? Infinity)

/** The per-item comparison of the report. */
export function summarizeItems(lines: readonly OfferLine[]): ItemOfferSummary[] {
  const items = [...new Set(lines.map((l) => l.itemNumber))].sort((a, b) => a - b)
  return items.map((itemNumber) => {
    const offers = lines.filter((l) => l.itemNumber === itemNumber).sort(byPosition)
    const priced = offers.filter((o) => o.unitPriceNoTax !== null)
    const own = offers.filter((o) => o.isOwn).sort(byPosition)[0] ?? null
    // The company's currency; without an own price, the most common one.
    let key: string | null = own && own.unitPriceNoTax !== null ? fold(own.currency ?? '') : null
    if (key === null && priced.length > 0) {
      const counts = new Map<string, number>()
      for (const o of priced) counts.set(fold(o.currency ?? ''), (counts.get(fold(o.currency ?? '')) ?? 0) + 1)
      key = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0]
    }
    const same = priced.filter((o) => fold(o.currency ?? '') === key)
    const prices = same.map((o) => o.unitPriceNoTax as number)
    const med = median(prices)
    const atypical = same.filter((o) => isAtypicalPrice(o.unitPriceNoTax, med))
    // By position (the cheapest first); the company's position still counts every offer.
    const cheapestOffer = same.find((o) => !atypical.includes(o)) ?? null
    const excludedFromCheapest = cheapestOffer ? same.slice(0, same.indexOf(cheapestOffer)) : atypical
    const ownPrice = own?.unitPriceNoTax ?? null
    return {
      itemNumber,
      articleCode: offers[0]?.articleCode ?? null,
      title: offers[0]?.itemTitle ?? null,
      offers,
      currency: currencyCode(same[0]?.currency ?? null),
      comparable: same.length,
      own,
      ownPosition: own && own.rankInItem !== null ? positionLabel(own.rankInItem, same.length) : null,
      cheapest: cheapestOffer ? { supplierName: cheapestOffer.supplierName, price: cheapestOffer.unitPriceNoTax as number } : null,
      atypical,
      excludedFromCheapest,
      median: med,
      ownVsCheapestPct: pctDiff(ownPrice, cheapestOffer?.unitPriceNoTax ?? null),
      ownVsMedianPct: pctDiff(ownPrice, med),
    }
  })
}

/** The company's own unit price (no tax) of an item in its uploaded report; currency as a code. */
export interface ReportPrice {
  price: number
  currency: string | null
}

/** Per item, the company's own price in the report (only items it offered on with a price). */
export function ownReportPrices(summaries: readonly ItemOfferSummary[]): Record<number, ReportPrice> {
  return Object.fromEntries(
    summaries.flatMap((s) =>
      s.own && s.own.unitPriceNoTax !== null
        ? [[s.itemNumber, { price: s.own.unitPriceNoTax, currency: currencyCode(s.own.currency) }] as const]
        : []
    )
  )
}

/** "Se excluyó 1 oferta atípica ($ 6.450,00, LOGISTICA 21 SAS)". Null when none was left out. */
export function excludedAtypicalText(summary: ItemOfferSummary): string | null {
  const excluded = summary.excludedFromCheapest
  if (excluded.length === 0) return null
  const money = (n: number | null) =>
    n === null ? '—' : summary.currency ? formatPrice(n, summary.currency) : n.toLocaleString('es-UY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const list = excluded.map((o) => `${money(o.unitPriceNoTax)}, ${o.supplierName}`).join('; ')
  return excluded.length === 1
    ? `Se excluyó 1 oferta atípica (${list})`
    : `Se excluyeron ${excluded.length} ofertas atípicas (${list})`
}

/** "26 ofertas en 3 ítems". */
export function reportCountsText(offers: number, items: number): string {
  return `${offers} ${offers === 1 ? 'oferta' : 'ofertas'} en ${items} ${items === 1 ? 'ítem' : 'ítems'}`
}

/** The Mercado tab's line for one item: the call's offers (from the company's report). */
export interface ItemOfferStats {
  currency: string | null
  min: number
  median: number
  n: number
}

/**
 * "Ofertas de este llamado (según tu reporte): mín $ X · mediana $ Y · N
 * ofertas"; with another prefix ("Ítem 2") where the heading already says it.
 */
export function offerStatsText(stats: ItemOfferStats, prefix = 'Ofertas de este llamado (según tu reporte)'): string {
  const money = (n: number) =>
    stats.currency ? formatPrice(n, stats.currency) : n.toLocaleString('es-UY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return `${prefix}: mín ${money(stats.min)} · mediana ${money(stats.median)} · ${stats.n} ${stats.n === 1 ? 'oferta' : 'ofertas'}`
}

export function itemOfferStats(summary: ItemOfferSummary): ItemOfferStats | null {
  if (!summary.cheapest || summary.median === null) return null
  return { currency: summary.currency, min: summary.cheapest.price, median: summary.median, n: summary.comparable }
}

/** One "Mi cotización" price to fill from the report. */
export interface QuoteFill {
  itemNumber: number
  articleCode: string | null
  unitPrice: number
  currency: QuoteCurrency
  ivaRate: IvaRate
}

/**
 * "Completar Mi cotización con tus precios del reporte": the company's price
 * for each call item it offered on and has no price in its quote. Never an
 * item with a price (never overwrites), never one the call does not have,
 * never a currency the quote cannot hold.
 */
export function quoteFillPlan(
  summaries: readonly ItemOfferSummary[],
  callItems: readonly { itemNumber: number; articleCode: string | null }[],
  quote: readonly { itemNumber: number; unitPrice: number | null }[]
): QuoteFill[] {
  const priced = new Set(quote.filter((l) => l.unitPrice !== null).map((l) => l.itemNumber))
  const call = new Map(callItems.map((i) => [i.itemNumber, i]))
  return summaries.flatMap((s) => {
    const item = call.get(s.itemNumber)
    const own = s.own
    if (!item || !own || own.unitPriceNoTax === null || priced.has(s.itemNumber)) return []
    const currency = currencyCode(own.currency)
    if (currency !== 'UYU' && currency !== 'USD') return []
    return [{ itemNumber: s.itemNumber, articleCode: item.articleCode, unitPrice: own.unitPriceNoTax, currency, ivaRate: ivaRateOf(own.tax) }]
  })
}
