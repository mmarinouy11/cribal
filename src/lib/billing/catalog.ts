// PAG1: the price catalog, in one place. Plan (EMPRESA | SOCIO) × period
// (MONTHLY | ANNUAL) → net price per currency; VAT added and rounded to
// cents. USD prices are fixed here; UYU prices come from the environment
// (no automatic exchange rate). Pure.

import type { BillingCycle } from '@prisma/client'
import type { BillingConfig, BillingCurrency } from './config'

export type BillingPlan = 'EMPRESA' | 'SOCIO'

/** SOCIO includes this many client companies; each extra one adds SOCIO_EXTRA per month. */
export const SOCIO_INCLUDED_CLIENTS = 5

interface NetPrices {
  EMPRESA_MONTHLY: number
  EMPRESA_ANNUAL: number
  /** Launch price of the annual EMPRESA plan (BILLING_LAUNCH_PRICE). */
  EMPRESA_ANNUAL_LAUNCH: number
  SOCIO_MONTHLY: number
  SOCIO_ANNUAL: number
  /** Per extra client, per month. */
  SOCIO_EXTRA: number
}

export const USD_NET_PRICES: NetPrices = {
  EMPRESA_MONTHLY: 29,
  EMPRESA_ANNUAL: 290,
  EMPRESA_ANNUAL_LAUNCH: 249,
  SOCIO_MONTHLY: 99,
  SOCIO_ANNUAL: 990,
  SOCIO_EXTRA: 15,
}

const UYU_ENV: Record<keyof NetPrices, string> = {
  EMPRESA_MONTHLY: 'BILLING_UYU_EMPRESA_MONTHLY',
  EMPRESA_ANNUAL: 'BILLING_UYU_EMPRESA_ANNUAL',
  EMPRESA_ANNUAL_LAUNCH: 'BILLING_UYU_EMPRESA_ANNUAL_LAUNCH',
  SOCIO_MONTHLY: 'BILLING_UYU_SOCIO_MONTHLY',
  SOCIO_ANNUAL: 'BILLING_UYU_SOCIO_ANNUAL',
  SOCIO_EXTRA: 'BILLING_UYU_SOCIO_EXTRA',
}

/** Net prices in pesos from BILLING_UYU_* (null when any is missing or invalid). */
export function uyuNetPrices(env: Record<string, string | undefined> = process.env): NetPrices | null {
  const out: Partial<NetPrices> = {}
  for (const [key, name] of Object.entries(UYU_ENV) as [keyof NetPrices, string][]) {
    const value = Number(env[name])
    // The launch price is optional: it falls back to the regular annual price.
    if (!Number.isFinite(value) || value <= 0) {
      if (key === 'EMPRESA_ANNUAL_LAUNCH') continue
      return null
    }
    out[key] = value
  }
  const prices = out as NetPrices
  if (!(prices.EMPRESA_ANNUAL_LAUNCH > 0)) prices.EMPRESA_ANNUAL_LAUNCH = prices.EMPRESA_ANNUAL
  return prices
}

/** A net amount with VAT, rounded to cents (29 → 35.38 at 22%). */
export function withVat(net: number, vatRate: number): number {
  return Math.round(net * (1 + vatRate) * 100 + 1e-6) / 100
}

export interface PriceQuote {
  plan: BillingPlan
  period: BillingCycle
  currency: BillingCurrency
  /** Net of VAT, per charge. */
  net: number
  vat: number
  /** What Mercado Pago charges each period. */
  gross: number
  /** SOCIO: extra clients over the included ones. */
  extraClients: number
  launchPrice: boolean
}

export class PriceUnavailableError extends Error {}

/**
 * The charge of a plan and period. SOCIO: base + max(0, clients − 5) × extra
 * per month (× 12 on the annual plan).
 */
export function quotePrice(
  plan: BillingPlan,
  period: BillingCycle,
  config: Pick<BillingConfig, 'currency' | 'vatRate' | 'launchPrice'>,
  options: { clients?: number; env?: Record<string, string | undefined> } = {}
): PriceQuote {
  const prices = config.currency === 'USD' ? USD_NET_PRICES : uyuNetPrices(options.env)
  if (!prices) throw new PriceUnavailableError('Faltan los precios en pesos (BILLING_UYU_*).')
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
  return { plan, period, currency: config.currency, net, vat: Math.round((gross - net) * 100) / 100, gross, extraClients, launchPrice }
}

/** "USD 35,38" / "$ 1.234,50" (es-UY). */
export function formatMoney(amount: number, currency: string): string {
  const value = new Intl.NumberFormat('es-UY', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount)
  return currency === 'UYU' ? `$ ${value}` : `${currency} ${value}`
}

export const PERIOD_LABEL: Record<BillingCycle, string> = { MONTHLY: 'Mensual', ANNUAL: 'Anual' }
export const PLAN_LABEL: Record<BillingPlan, string> = { EMPRESA: 'Empresa', SOCIO: 'Socio' }
