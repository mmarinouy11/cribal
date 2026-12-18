// PAG1: the price catalog, in one place. Plan (EMPRESA | SOCIO) × period
// (MONTHLY | ANNUAL) → net price in USD; VAT added and rounded to cents.
// PAG1.2: prices are always USD (BILLING_PRICE_CURRENCY); the charge is in
// the billing currency (UYU): USD with VAT × the BCU rate, rounded to cents
// (convertCharge). The BILLING_UYU_* peso prices of PAG1 are no longer read.
// Pure.

import type { BillingCycle } from '@prisma/client'
import type { BillingConfig, BillingCurrency } from './config'

export type BillingPlan = 'EMPRESA' | 'SOCIO'

/** SOCIO includes this many client companies; each extra one adds SOCIO_EXTRA per month. */
export const SOCIO_INCLUDED_CLIENTS = 5

export const USD_NET_PRICES = {
  EMPRESA_MONTHLY: 29,
  EMPRESA_ANNUAL: 290,
  /** Launch price of the annual EMPRESA plan (BILLING_LAUNCH_PRICE). */
  EMPRESA_ANNUAL_LAUNCH: 249,
  SOCIO_MONTHLY: 99,
  SOCIO_ANNUAL: 990,
  /** Per extra client, per month. */
  SOCIO_EXTRA: 15,
} as const

/** Round to cents (half up, tolerant of binary float noise). */
export function round2(value: number): number {
  return Math.round(value * 100 + (value >= 0 ? 1e-6 : -1e-6)) / 100
}

/** A net amount with VAT, rounded to cents (29 → 35.38 at 22%). */
export function withVat(net: number, vatRate: number): number {
  return round2(net * (1 + vatRate))
}

/** The charge in the billing currency: the USD price with VAT × the rate, rounded to cents. */
export function convertCharge(grossUsd: number, rate: number): number {
  return round2(grossUsd * rate)
}

export interface PriceQuote {
  plan: BillingPlan
  period: BillingCycle
  /** Always USD (the catalog). */
  currency: 'USD'
  /** Net of VAT, per charge. */
  net: number
  vat: number
  /** Price per charge, VAT included, in USD. */
  gross: number
  /** SOCIO: extra clients over the included ones. */
  extraClients: number
  launchPrice: boolean
}

/**
 * The price of a plan and period. SOCIO: base + max(0, clients − 5) × extra
 * per month (× 12 on the annual plan).
 */
export function quotePrice(
  plan: BillingPlan,
  period: BillingCycle,
  config: Pick<BillingConfig, 'vatRate' | 'launchPrice'>,
  options: { clients?: number } = {}
): PriceQuote {
  const prices = USD_NET_PRICES
  let net: number
  let extraClients = 0
  let launchPrice = false
  if (plan === 'EMPRESA') {
    launchPrice = period === 'ANNUAL' && config.launchPrice
    net = period === 'MONTHLY' ? prices.EMPRESA_MONTHLY : launchPrice ? prices.EMPRESA_ANNUAL_LAUNCH : prices.EMPRESA_ANNUAL
  } else {
    extraClients = Math.max(0, Math.floor(options.clients ?? 0) - SOCIO_INCLUDED_CLIENTS)
    const extraPerCharge = extraClients * prices.SOCIO_EXTRA * (period === 'ANNUAL' ? 12 : 1)
    net = (period === 'MONTHLY' ? prices.SOCIO_MONTHLY : prices.SOCIO_ANNUAL) + extraPerCharge
  }
  const gross = withVat(net, config.vatRate)
  return { plan, period, currency: 'USD', net, vat: round2(gross - net), gross, extraClients, launchPrice }
}

/**
 * PAG1.3: what the annual plan saves against twelve monthly charges, net of
 * VAT (the landing and /plan show the same numbers). Equivalent per month,
 * yearly saving, free months and the rounded percentage.
 */
export interface AnnualSavings {
  monthlyNet: number
  annualNet: number
  perMonthNet: number
  savedNet: number
  /** Saved months of the monthly price (2 for the base annual; 3.4 at the launch price). */
  freeMonths: number
  /** Rounded % of twelve monthly charges (17 for the base annual). */
  pct: number
  launchPrice: boolean
}

export function annualSavings(
  plan: BillingPlan,
  config: Pick<BillingConfig, 'launchPrice'>,
  options: { clients?: number } = {}
): AnnualSavings {
  const noVat = { vatRate: 0, launchPrice: config.launchPrice }
  const monthly = quotePrice(plan, 'MONTHLY', noVat, options)
  const annual = quotePrice(plan, 'ANNUAL', noVat, options)
  const yearOfMonths = monthly.net * 12
  const savedNet = round2(yearOfMonths - annual.net)
  return {
    monthlyNet: monthly.net,
    annualNet: annual.net,
    perMonthNet: round2(annual.net / 12),
    savedNet,
    freeMonths: Math.round((savedNet / monthly.net) * 10) / 10,
    pct: Math.round((savedNet / yearOfMonths) * 100),
    launchPrice: annual.launchPrice,
  }
}

/** "USD 29" / "USD 24,17": decimals only when needed. */
function usdAmount(amount: number): string {
  const whole = Number.isInteger(amount)
  return `USD ${new Intl.NumberFormat('es-UY', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 }).format(amount)}`
}

/** "Equivale a USD 24,17/mes · ahorrás USD 58 por año (2 meses gratis)". */
export function annualSavingsLine(s: AnnualSavings): string {
  const months = new Intl.NumberFormat('es-UY', { maximumFractionDigits: 1 }).format(s.freeMonths)
  const free = s.freeMonths === 1 ? '1 mes gratis' : `${months} meses gratis`
  return `Equivale a ${usdAmount(s.perMonthNet)}/mes · ahorrás ${usdAmount(s.savedNet)} por año (${free})`
}

/** "Ahorrás ~17%". */
export function annualSavingsBadge(s: AnnualSavings): string {
  return `Ahorrás ~${s.pct}%`
}

export const LAUNCH_PRICE_LABEL = 'Precio de lanzamiento'

export interface FxUsed {
  rate: number
  /** The BCU quote day, "YYYY-MM-DD". */
  date: string
}

export interface ChargeAmount {
  currency: BillingCurrency
  amount: number
  /** Null when no conversion was needed (charging in USD). */
  fx: FxUsed | null
}

/**
 * What Mercado Pago charges for a USD price: the same in USD, or converted
 * with the rate when charging in UYU (the rate is then required).
 */
export function chargeAmount(grossUsd: number, chargeCurrency: BillingCurrency, fx: FxUsed | null): ChargeAmount {
  if (chargeCurrency === 'USD') return { currency: 'USD', amount: grossUsd, fx: null }
  if (!fx || !(fx.rate > 0)) throw new Error('Se necesita la cotización para cobrar en pesos')
  return { currency: 'UYU', amount: convertCharge(grossUsd, fx.rate), fx }
}

/** "USD 35,38" / "$ 1.234,50" (es-UY). */
export function formatMoney(amount: number, currency: string): string {
  const value = new Intl.NumberFormat('es-UY', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount)
  return currency === 'UYU' ? `$ ${value}` : `${currency} ${value}`
}

/** "USD 29" (whole) / "USD 29,50". */
export function formatUsdPrice(amount: number): string {
  const whole = Number.isInteger(amount)
  return `USD ${new Intl.NumberFormat('es-UY', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 }).format(amount)}`
}

/** A BCU rate: "$ 43,512" (as published, up to 4 decimals). */
export function formatRate(rate: number): string {
  return `$ ${new Intl.NumberFormat('es-UY', { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(rate)}`
}

/** "16/12" from "2026-12-16". */
export function shortDay(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date)
  return m ? `${m[3]}/${m[2]}` : date
}

export const PERIOD_LABEL: Record<BillingCycle, string> = { MONTHLY: 'Mensual', ANNUAL: 'Anual' }
export const PLAN_LABEL: Record<BillingPlan, string> = { EMPRESA: 'Empresa', SOCIO: 'Socio' }
