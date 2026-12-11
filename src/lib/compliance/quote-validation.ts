import type { TenderItem } from '@/lib/scraper/arce-parser'
import type { Quoting } from '@/lib/tender-conditions/schema'
import { trustedValue, numbersIn } from '@/lib/tender-conditions/value-check'
import { itemQuantity, quoteTotals, type QuoteLineValues } from '@/lib/quote/quote'
import { CURRENCY_LABEL, VAT_LABEL } from '@/lib/tender-conditions/view'

// "Mi cotización" against the pliego (PROP1): currency, VAT basis, partial
// quoting and max price — trusted values only (a value not written in its
// citation is ignored). Pure, unit-tested; shown in Mi cotización, above the
// table, with each error on its line.

export type QuoteIssueLevel = 'error' | 'warning' | 'info'

export interface QuoteIssue {
  level: QuoteIssueLevel
  message: string
}

export interface QuoteValidation {
  issues: QuoteIssue[]
  /** Per item number: what is wrong with that line. */
  lineErrors: Record<number, string>
  /** The pliego asks for prices WITH VAT included: Mi cotización and the Word show them so. */
  vatIncluded: boolean
  /** The currency the pliego asks for (null when any / unknown). */
  currency: 'UYU' | 'USD' | null
}

/**
 * What Mi cotización is checked against, in one line ("Pesos uruguayos ·
 * Precios sin IVA · Todos los ítems · Precio máximo …"): trusted values only.
 * Null when the pliego says nothing usable. Pure.
 */
export function quotingRulesText(quoting: Quoting | null): string | null {
  const currency = trustedValue(quoting?.currency ?? null)
  const vat = trustedValue(quoting?.vatBasis ?? null)
  const partial = trustedValue(quoting?.partialItemsAllowed ?? null)
  const max = trustedValue(quoting?.maxPrice ?? null)
  const parts = [
    currency && CURRENCY_LABEL[currency.value],
    vat && VAT_LABEL[vat.value],
    partial && (partial.value ? 'Cotización parcial permitida' : 'Todos los ítems'),
    max && `Precio máximo ${max.value}`,
  ].filter((p): p is string => Boolean(p))
  return parts.length ? parts.join(' · ') : null
}

const fmt = (n: number) => n.toLocaleString('es-UY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** A unit price without VAT → with VAT (cents). */
export function withVat(price: number, ivaRate: number): number {
  return Math.round(price * (1 + ivaRate / 100) * 100) / 100
}

export function validateQuoteAgainstConditions(
  quoting: Quoting | null,
  lines: readonly QuoteLineValues[],
  items: readonly TenderItem[],
  opts: { quotingMissing?: boolean } = {}
): QuoteValidation {
  const issues: QuoteIssue[] = []
  if (opts.quotingMissing) {
    issues.push({
      level: 'warning',
      message: 'Sin datos del pliego sobre la forma de cotizar (no pudimos extraerla): revisala en el pliego o probá Regenerar.',
    })
  }
  const lineErrors: Record<number, string> = {}
  const currencyField = trustedValue(quoting?.currency ?? null)
  const vatField = trustedValue(quoting?.vatBasis ?? null)
  const partialField = trustedValue(quoting?.partialItemsAllowed ?? null)
  const maxField = trustedValue(quoting?.maxPrice ?? null)
  const currency = currencyField && currencyField.value !== 'ANY' ? currencyField.value : null
  const vatIncluded = vatField?.value === 'CON_IVA'
  const itemNumbers = new Set(items.map((i) => i.itemNumber))
  const priced = lines.filter((l) => itemNumbers.has(l.itemNumber) && l.unitPrice !== null && l.unitPrice > 0)

  // Currency.
  if (currency) {
    const wrong = priced.filter((l) => l.currency !== currency)
    for (const l of wrong) lineErrors[l.itemNumber] = `El pliego pide cotizar en ${CURRENCY_LABEL[currency].toLowerCase()}.`
    if (wrong.length > 0) {
      issues.push({
        level: 'error',
        message: `${wrong.length} ítem(s) cotizado(s) en otra moneda: el pliego pide ${CURRENCY_LABEL[currency].toLowerCase()} (ítem${
          wrong.length === 1 ? '' : 's'
        } ${wrong.map((l) => l.itemNumber).join(', ')}).`,
      })
    }
  }

  // VAT basis.
  if (vatIncluded) {
    issues.push({
      level: 'info',
      message: 'El pliego pide precios con IVA incluido: Mi cotización calcula el precio con IVA y el Word lo muestra así.',
    })
  }

  // Partial quoting.
  if (partialField?.value === false) {
    const pricedNumbers = new Set(priced.map((l) => l.itemNumber))
    const missing = items.filter((i) => !pricedNumbers.has(i.itemNumber))
    if (missing.length > 0) {
      issues.push({
        level: 'error',
        message: `El pliego exige cotizar todos los ítems: faltan ${missing.length} (ítem${missing.length === 1 ? '' : 's'} ${missing
          .map((i) => i.itemNumber)
          .join(', ')}).`,
      })
    }
  }

  // Max price: the largest amount written in the trusted value, against the total
  // in the pliego's currency (with VAT when the pliego asks for VAT included).
  if (maxField) {
    const ceiling = Math.max(0, ...numbersIn(maxField.value))
    const totals = quoteTotals(priced, items).byCurrency
    const total = totals.find((t) => t.currency === (currency ?? 'UYU'))
    if (ceiling > 0 && total) {
      const amount = vatIncluded ? total.total : total.subtotal
      if (amount > ceiling) {
        issues.push({
          level: 'warning',
          message: `El total ${vatIncluded ? 'con IVA' : 'sin IVA'} (${total.currency} ${fmt(amount)}) supera el precio máximo del pliego (${maxField.value}).`,
        })
      }
    }
  }

  return { issues, lineErrors, vatIncluded, currency }
}

/** Whether exporting should ask for confirmation ("Exportar igual"). */
export function hasBlockingIssues(v: Pick<QuoteValidation, 'issues'>): boolean {
  return v.issues.some((i) => i.level === 'error')
}

/** Line values with VAT, for the columns shown when the pliego asks for VAT included. */
export function lineWithVat(
  line: Pick<QuoteLineValues, 'unitPrice' | 'ivaRate'>,
  item: Pick<TenderItem, 'quantity'>
): { unitWithVat: number | null; totalWithVat: number | null } {
  if (line.unitPrice === null || !(line.unitPrice > 0)) return { unitWithVat: null, totalWithVat: null }
  const unitWithVat = withVat(line.unitPrice, line.ivaRate)
  const qty = itemQuantity(item)
  return { unitWithVat, totalWithVat: qty === null ? null : withVat(line.unitPrice * qty, line.ivaRate) }
}
