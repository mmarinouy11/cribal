import { formatWallDate } from '@/lib/dates'
import type { ReferenceStats } from './award-matching'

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

