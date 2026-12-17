// PAG1: Spanish labels for billing states (UI and mails). Pure.

import type { BillingCycle } from '@prisma/client'
import { formatTrialDate } from '@/lib/subscriptions/display'
import { formatMoney, type PriceQuote } from './catalog'

export const BILLING_STATUS_LABELS: Readonly<Record<string, string>> = {
  pending: 'Esperando confirmación',
  authorized: 'Activa',
  paused: 'Pausada',
  cancelled: 'Cancelada',
}

export const PAYMENT_STATUS_LABELS: Readonly<Record<string, string>> = {
  approved: 'Aprobado',
  rejected: 'Rechazado',
  pending: 'Pendiente',
  refunded: 'Devuelto',
}

/** "por mes" / "por año". */
export function perPeriod(period: BillingCycle): string {
  return period === 'MONTHLY' ? 'por mes' : 'por año'
}

/** "USD 35,38 por mes". */
export function amountPerPeriod(amount: number, currency: string, period: BillingCycle): string {
  return `${formatMoney(amount, currency)} ${perPeriod(period)}`
}

/** "USD 29,00 + IVA (22%)" plus the SOCIO extras and the launch price, if any. */
export function quoteNote(quote: PriceQuote & { clients?: number }, vatRate: number): string {
  const parts = [`${formatMoney(quote.net, quote.currency)} + IVA (${Math.round(vatRate * 100)}%)`]
  if (quote.plan === 'SOCIO') {
    parts.push(
      quote.extraClients > 0
        ? `incluye 5 clientes + ${quote.extraClients} extra`
        : `incluye hasta 5 clientes${quote.clients !== undefined ? ` (tenés ${quote.clients})` : ''}`
    )
  }
  if (quote.launchPrice) parts.push('precio de lanzamiento')
  return parts.join(' · ')
}

/** When the first charge happens, in a sentence. */
export function startNote(startDate: Date | null, reason: 'trial' | 'courtesy' | 'paid' | null): string {
  if (!startDate) return 'El primer cobro se hace al confirmar en Mercado Pago.'
  const what = reason === 'courtesy' ? 'tu período de cortesía' : reason === 'paid' ? 'el período que ya pagaste' : 'tu prueba'
  return `El primer cobro es el ${formatTrialDate(startDate)}, cuando termina ${what}. Hasta entonces no se te cobra nada.`
}

/** Plan / period change: when the new amount starts, and no proration. */
export function changeNote(paidUntil: Date | null): string {
  const from = paidUntil ? `el ${formatTrialDate(paidUntil)}, cuando termina el período que ya pagaste` : 'el próximo cobro'
  return `El plan nuevo empieza ${from}. No hay prorrateo: hasta entonces seguís con el plan actual y no se cobra la diferencia.`
}
