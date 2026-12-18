// PAG1: billing settings, all from the environment. Everything new is behind
// BILLING_ENABLED (default false): with false the UI shows nothing new and no
// subscription can be created; the webhook still answers 200.

export type BillingCurrency = 'USD' | 'UYU'
export type MpEnv = 'sandbox' | 'production'

export interface BillingConfig {
  enabled: boolean
  /**
   * PAG1.2: the currency Mercado Pago charges in (BILLING_CURRENCY, default
   * UYU — Mercado Pago Uruguay rejects USD preapprovals). Prices are defined
   * and shown in priceCurrency (USD); the UYU amount comes from the BCU rate.
   */
  currency: BillingCurrency
  /** BILLING_PRICE_CURRENCY: the catalog's currency. Only USD. */
  priceCurrency: 'USD'
  /** 0.22 = IVA 22%. */
  vatRate: number
  /** Annual EMPRESA at the launch price (USD 249 instead of 290). */
  launchPrice: boolean
  graceDays: number
  mpEnv: MpEnv
  /**
   * MP_TEST_PAYER_EMAIL: in sandbox Mercado Pago only accepts a test buyer as
   * the payer ("Both payer and collector must be real or test users").
   */
  testPayerEmail: string | null
}

type Env = Record<string, string | undefined>

function flag(value: string | undefined): boolean {
  return ['1', 'true', 'yes', 'si', 'sí'].includes((value ?? '').trim().toLowerCase())
}

function number(value: string | undefined, fallback: number): number {
  const parsed = value != null && value.trim() !== '' ? Number(value) : Number.NaN
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback
}

/** The billing settings for an environment (process.env by default). Pure. */
export function billingConfig(env: Env = process.env): BillingConfig {
  return {
    enabled: flag(env.BILLING_ENABLED),
    currency: (env.BILLING_CURRENCY ?? '').trim().toUpperCase() === 'USD' ? 'USD' : 'UYU',
    priceCurrency: 'USD',
    vatRate: number(env.BILLING_VAT_RATE, 0.22),
    launchPrice: flag(env.BILLING_LAUNCH_PRICE),
    graceDays: Math.round(number(env.BILLING_GRACE_DAYS, 5)),
    mpEnv: (env.MP_ENV ?? '').trim().toLowerCase() === 'production' ? 'production' : 'sandbox',
    testPayerEmail: env.MP_TEST_PAYER_EMAIL?.trim() || null,
  }
}

export function isBillingEnabled(env: Env = process.env): boolean {
  return billingConfig(env).enabled
}
