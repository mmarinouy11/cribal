import { formatWallDate } from '@/lib/dates'
import { splitQuantityUnit, type TenderItem } from '@/lib/scraper/arce-parser'
import { toDisplayCase } from '@/lib/text/display-case'
import { normalizeCharacteristics } from './constraints'
import { characteristicsLabel, normalizeUnit, type ReferenceStats } from './award-matching'

// Text helpers of the Mercado tab (pure, unit-tested).

const SYMBOL: Record<string, string> = { UYU: '$', USD: 'U$S', EUR: '€', UI: 'UI', UR: 'UR' }

/** "$ 9.500,00", "U$S 1.250,00": two decimals, currency always shown. */
export function formatPrice(amount: number, currency: string): string {
  const n = amount.toLocaleString('es-UY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return `${SYMBOL[currency] ?? currency} ${n}`
}

export function dateLabel(iso: string | null): string {
  return iso ? formatWallDate(new Date(iso)) : '—'
}

/** "Referencia sin IVA: mediana $ X · última $ Y (DD/MM/YYYY) · rango $ A – $ B · n precios". */
export function referenceLine(ref: ReferenceStats): string {
  const per = ref.unit && ref.unit !== 'UNIDAD' ? ` por ${ref.unit}` : ''
  return [
    `Referencia sin IVA${per}: mediana ${formatPrice(ref.median, ref.currency)}`,
    `última ${formatPrice(ref.last.price, ref.currency)} (${dateLabel(ref.last.date)})`,
    `rango ${formatPrice(ref.min, ref.currency)} – ${formatPrice(ref.max, ref.currency)}`,
    `${ref.n} ${ref.n === 1 ? 'precio' : 'precios'}`,
  ].join(' · ')
}


/**
 * One line per tender item in Detalle: "7 × Equipo de aire acondicionado split ·
 * Potencia 18.000 BTU/h" (+ "· USD" when the item is not in pesos). Non-unit
 * quantities keep their unit ("500 KG × Cemento portland").
 */
export function itemSummaryLine(item: TenderItem): string {
  const { quantity, unit } = splitQuantityUnit(item.quantity ?? '')
  const amount = quantity !== null ? quantity.toLocaleString('es-UY', { maximumFractionDigits: 2 }) : null
  const qty = amount ? (normalizeUnit(unit) === 'UNIDAD' || !unit ? `${amount} × ` : `${amount} ${unit} × `) : ''
  const parts = [`${qty}${toDisplayCase(item.name)}`]
  const chars = characteristicsLabel(item.characteristics)
  if (chars) parts.push(chars)
  if (item.currency && item.currency !== 'UYU') parts.push(item.currency)
  return parts.join(' · ')
}

/**
 * "Potencia: 18000 BTU / H · Tipo: SPLIT": an item's characteristics as ARCE
 * shows them (label: value), separated by " · "; "" when there are none.
 */
export function characteristicsText(characteristics: Record<string, string> | undefined): string {
  // Labels without the " (*)" of mandatory characteristics; empty values left out.
  return Object.entries(normalizeCharacteristics(characteristics))
    .filter(([label, value]) => label.trim() && value.trim())
    .map(([label, value]) => `${label}: ${value}`)
    .join(' · ')
}
