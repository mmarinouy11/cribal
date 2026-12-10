import { characteristicsLabel } from '@/lib/market/award-matching'
import { formatItemQuantity, type TenderItem } from '@/lib/scraper/arce-parser'
import { toDisplayCase } from '@/lib/text/display-case'
import { itemQuantity, quoteTotals, type CurrencyTotals } from './quote'

// The quote as it goes into the proposal Word document, which is sent to the
// buying organism. Built from an explicit allow-list of fields: market
// references, medians, differences, outliers and the internal note are never
// read here, so they cannot leak into the document. Pure, unit-tested.

/** A priced line with VAT (cents): unit and, with a quantity, the line total. */
function lineWithVat(line: { unitPrice: number; ivaRate: number }, item: Pick<TenderItem, 'quantity'>) {
  const unitPriceWithVat = Math.round(line.unitPrice * (1 + line.ivaRate / 100) * 100) / 100
  const qty = itemQuantity(item)
  return {
    unitPriceWithVat,
    totalWithVat: qty === null ? null : Math.round(line.unitPrice * qty * (1 + line.ivaRate / 100) * 100) / 100,
  }
}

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
  /** Null when the call publishes no quantity (convenio marco). */
  quantity: string | null
  unitPrice: number
  currency: string
  ivaRate: number
  /** Null without quantity. */
  subtotal: number | null
  /** Unit price with this row's IVA (shown when the pliego asks for prices with VAT). */
  unitPriceWithVat: number
  /** Subtotal with IVA; null without quantity. */
  totalWithVat: number | null
}

export interface QuoteDocument {
  rows: QuoteDocRow[]
  /** Per currency, over the rows WITH quantity: subtotal without IVA, IVA, total with IVA. */
  totals: CurrencyTotals[]
  /** Whether the "Marca / Modelo" column is shown (some row has one). */
  showBrandModel: boolean
  /**
   * Some row has a quantity: Cantidad / Subtotal columns and totals. Without any
   * (convenio marco) the table is Ítem · Descripción · Marca/Modelo · Precio
   * unitario sin IVA · Moneda · IVA, with no totals.
   */
  hasQuantities: boolean
  /** Priced rows without quantity, left out of the totals (mixed calls). */
  rowsWithoutQuantity: number
  /**
   * The pliego asks for prices WITH VAT included (quoting.vatBasis CON_IVA):
   * the table shows "Precio unitario con IVA" and "Total con IVA" per line.
   */
  vatIncluded: boolean
}

/** Items of the call that have no unit price (they are left out of the document). */
export function unpricedItemCount(lines: readonly QuoteExportLine[], items: readonly TenderItem[]): number {
  const priced = new Set(lines.filter((l) => l.unitPrice !== null && l.unitPrice > 0).map((l) => l.itemNumber))
  return items.filter((i) => !priced.has(i.itemNumber)).length
}

/** The quote table for the document; null when no item has a price. */
export function quoteDocument(
  lines: readonly QuoteExportLine[],
  items: readonly TenderItem[],
  opts: { vatIncluded?: boolean } = {}
): QuoteDocument | null {
  const byNumber = new Map(lines.map((l) => [l.itemNumber, l]))
  const rows: QuoteDocRow[] = []
  for (const item of items) {
    const line = byNumber.get(item.itemNumber)
    if (!line || line.unitPrice === null || !(line.unitPrice > 0)) continue
    const chars = characteristicsLabel(item.characteristics)
    const brandModel = [line.brand?.trim(), line.model?.trim()].filter(Boolean).join(' · ') || null
    const qty = itemQuantity(item)
    rows.push({
      itemNumber: item.itemNumber,
      description: [toDisplayCase(item.name), chars].filter(Boolean).join(' — '),
      brandModel,
      quantity: qty === null ? null : (formatItemQuantity(item.quantity) ?? String(qty)),
      unitPrice: line.unitPrice,
      currency: line.currency,
      ivaRate: line.ivaRate,
      subtotal: qty === null ? null : Math.round(line.unitPrice * qty * 100) / 100,
      ...lineWithVat({ unitPrice: line.unitPrice, ivaRate: line.ivaRate }, item),
    })
  }
  if (rows.length === 0) return null
  const totals = quoteTotals(
    lines.map((l) => ({ itemNumber: l.itemNumber, unitPrice: l.unitPrice, currency: l.currency, ivaRate: l.ivaRate })),
    items
  ).byCurrency
  const withQuantity = rows.filter((r) => r.quantity !== null).length
  return {
    rows,
    totals,
    showBrandModel: rows.some((r) => r.brandModel !== null),
    hasQuantities: withQuantity > 0,
    rowsWithoutQuantity: rows.length - withQuantity,
    vatIncluded: opts.vatIncluded === true,
  }
}
