// PAG1: Spanish labels for billing states (UI and mails). Pure.

import type { BillingCycle } from '@prisma/client'
import { formatTrialDate } from '@/lib/subscriptions/display'
import { formatMoney, formatRate, formatUsdPrice, shortDay, type ChargeAmount, type PriceQuote } from './catalog'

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

/** "USD 29 + IVA (22%)" plus the SOCIO extras and the launch price, if any. */
export function quoteNote(quote: PriceQuote & { clients?: number }, vatRate: number): string {
  const parts = [`${formatUsdPrice(quote.net)} + IVA (${Math.round(vatRate * 100)}%)`]
  if (quote.plan === 'SOCIO') {
    parts.push(
      quote.extraClients > 0
        ? `incluye 5 clientes + ${quote.extraClients} extra`
        : `incluye hasta 5 clientes${quote.clients !== undefined ? ` (tenés ${quote.clients})` : ''}`
    )
  }
  return parts.join(' · ')
}

/** "$ 1.539,45 (USD 35,38 × cotización BCU del 16/12: $ 43,512)"; plain amount when charging in USD. */
export function chargeBreakdown(charge: ChargeAmount, grossUsd: number): string {
  const amount = formatMoney(charge.amount, charge.currency)
  if (!charge.fx) return amount
  return `${amount} (${formatMoney(grossUsd, 'USD')} × cotización BCU del ${shortDay(charge.fx.date)}: ${formatRate(charge.fx.rate)})`
}

/** A stored subscription: "$ 1.539,45 por mes (USD 35,38 · cotización BCU del 16/12: $ 43,512)". */
export function storedChargeLabel(
  sub: { amount: unknown; currency: string; period: BillingCycle; amountUsd?: unknown; lastFxRate?: unknown; lastFxDate?: Date | null }
): string {
  const base = amountPerPeriod(Number(sub.amount), sub.currency, sub.period)
  if (sub.currency === 'USD' || sub.amountUsd == null) return base
  const fx =
    sub.lastFxRate != null && sub.lastFxDate
      ? ` · cotización BCU del ${shortDay(sub.lastFxDate.toISOString())}: ${formatRate(Number(sub.lastFxRate))}`
      : ''
  return `${base} (${formatMoney(Number(sub.amountUsd), 'USD')} IVA incl.${fx})`
}

export const FX_RECALC_NOTE = 'Antes de cada cobro recalculamos el monto en pesos con la cotización vigente.'

/**
 * PAG1.2: the peso amount at the confirm step. Charged today: "Hoy se cobran
 * $X (…)"; the first charge later: "Con la cotización de hoy serían $X (…)".
 */
export function confirmChargeNote(charge: ChargeAmount, grossUsd: number, chargesToday: boolean, period?: BillingCycle): string {
  if (!charge.fx) return chargesToday ? `Hoy se cobran ${chargeBreakdown(charge, grossUsd)}.` : ''
  if (chargesToday) return `Hoy se cobran ${chargeBreakdown(charge, grossUsd)}. ${FX_RECALC_NOTE}`
  // PAG1.3: the selected period's total in pesos ("… por año").
  const each = period ? ` ${perPeriod(period)}` : ''
  return `Con la cotización de hoy serían ${formatMoney(charge.amount, charge.currency)}${each} (${formatMoney(grossUsd, 'USD')} × cotización BCU del ${shortDay(charge.fx.date)}: ${formatRate(charge.fx.rate)}). ${FX_RECALC_NOTE}`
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
