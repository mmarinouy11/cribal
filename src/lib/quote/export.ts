import { characteristicsLabel } from '@/lib/market/award-matching'
import { formatItemQuantity, type TenderItem } from '@/lib/scraper/arce-parser'
import { toDisplayCase } from '@/lib/text/display-case'
import { itemQuantity, quoteTotals, type CurrencyTotals } from './quote'

// The quote as it goes into the proposal Word document, which is sent to the
// buying organism. Built from an explicit allow-list of fields: market
// references, medians, differences, outliers and the internal note are never
// read here, so they cannot leak into the document. Pure, unit-tested.

/** The quote fields the document may use (deliberately no `note`). */
export interface QuoteExportLine {
  itemNumber: number
  unitPrice: number | null
  currency: string
  ivaRate: number
  brand: string | null
  model: string | null
}

export interface QuoteDocRow {
  itemNumber: number
  description: string
  /** "Marca · Modelo" or null. */
  brandModel: string | null
  quantity: string
  unitPrice: number
  currency: string
  subtotal: number
}

export interface QuoteDocument {
  rows: QuoteDocRow[]
  /** Per currency: subtotal without IVA, IVA, total with IVA. */
  totals: CurrencyTotals[]
  /** Whether the "Marca / Modelo" column is shown (some row has one). */
  showBrandModel: boolean
}

/** Items of the call that have no unit price (they are left out of the document). */
export function unpricedItemCount(lines: readonly QuoteExportLine[], items: readonly TenderItem[]): number {
  const priced = new Set(lines.filter((l) => l.unitPrice !== null && l.unitPrice > 0).map((l) => l.itemNumber))
  return items.filter((i) => !priced.has(i.itemNumber)).length
}

/** The quote table for the document; null when no item has a price. */
export function quoteDocument(lines: readonly QuoteExportLine[], items: readonly TenderItem[]): QuoteDocument | null {
  const byNumber = new Map(lines.map((l) => [l.itemNumber, l]))
  const rows: QuoteDocRow[] = []
  for (const item of items) {
    const line = byNumber.get(item.itemNumber)
    if (!line || line.unitPrice === null || !(line.unitPrice > 0)) continue
    const chars = characteristicsLabel(item.characteristics)
    const brandModel = [line.brand?.trim(), line.model?.trim()].filter(Boolean).join(' · ') || null
    rows.push({
      itemNumber: item.itemNumber,
      description: [toDisplayCase(item.name), chars].filter(Boolean).join(' — '),
      brandModel,
      quantity: formatItemQuantity(item.quantity) ?? String(itemQuantity(item)),
      unitPrice: line.unitPrice,
      currency: line.currency,
      subtotal: Math.round(line.unitPrice * itemQuantity(item) * 100) / 100,
    })
  }
  if (rows.length === 0) return null
  const totals = quoteTotals(
    lines.map((l) => ({ itemNumber: l.itemNumber, unitPrice: l.unitPrice, currency: l.currency, ivaRate: l.ivaRate })),
    items
  ).byCurrency
  return { rows, totals, showBrandModel: rows.some((r) => r.brandModel !== null) }
}
