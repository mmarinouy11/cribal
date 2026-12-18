// Landing prices. All amounts are USD, IVA (22%) NOT included. The numbers of
// the plans Cribal charges (Empresa, Socio) come from the billing catalog
// (lib/billing/catalog.ts), so the landing and /plan always show the same
// prices, extras and annual savings; Socio Red ("desde", a convenir) lives
// here. Copy is Spanish (voseo). Only presentation.

import {
  annualSavings,
  annualSavingsBadge,
  annualSavingsLine,
  LAUNCH_PRICE_LABEL,
  SOCIO_INCLUDED_CLIENTS,
  USD_NET_PRICES,
  type BillingPlan,
} from '@/lib/billing/catalog'

export type PlanId = 'socio' | 'socio-red' | 'empresa'
export type Audience = 'socio' | 'empresa'

/** How to read the headline price: a fixed amount or "desde". No plan is free. */
export type PriceKind = 'fixed' | 'from'

export interface Plan {
  id: PlanId
  name: string
  audience: Audience
  tagline: string
  priceKind: PriceKind
  /** Monthly USD. */
  monthlyUsd: number
  /** Base annual USD = 10 × monthly. */
  annualUsd: number
  /** Launch annual USD override (e.g. Empresa 249), if any. */
  launchAnnualUsd?: number
  /** Included companies / clients (the per-extra price is added by period). */
  empresas: string
  /** Clients included in the price (socio plans). */
  includedClients?: number
  /** Monthly USD per client beyond the included ones (annual = 12 ×, as charged). */
  extraClientMonthlyUsd?: number
  /** The billing catalog plan behind the card (absent: priced by agreement). */
  billingPlan?: BillingPlan
  usuarios: string
  trialDays?: number
  /** What the free trial includes, shown on the card (e.g. client limit). */
  trialNote?: string
  cta: { label: string; href: string }
  /** Small note under the CTA. */
  ctaNote?: string
  features: string[]
  highlight?: boolean
}

/** USD amount formatted es-UY: "." thousands, "," decimals. */
export function formatUsd(amount: number, opts: { decimals?: number } = {}): string {
  const decimals = opts.decimals ?? 0
  return new Intl.NumberFormat('es-UY', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(amount)
}

/** Annual price for a monthly one: 10 months (two free). */
export function annualFromMonthly(monthlyUsd: number): number {
  return monthlyUsd * 10
}

/** Per-month equivalent of an annual price (over the 12 months of the year). */
export function monthlyEquivalent(annualUsd: number): number {
  return annualUsd / 12
}

export const IVA_PERCENT = 22
export const ANNUAL_MONTHS = 10 // billed months in the annual plan (2 free)

// Card order: Empresa, Socio (highlighted, "Para estudios"), Socio Red.
export const PLANS: Plan[] = [
  {
    id: 'empresa',
    name: 'Empresa',
    audience: 'empresa',
    tagline: 'Para una empresa que vende al Estado.',
    priceKind: 'fixed',
    monthlyUsd: USD_NET_PRICES.EMPRESA_MONTHLY, // 29
    annualUsd: USD_NET_PRICES.EMPRESA_ANNUAL, // 290
    launchAnnualUsd: USD_NET_PRICES.EMPRESA_ANNUAL_LAUNCH, // 249
    billingPlan: 'EMPRESA',
    empresas: '1 empresa',
    usuarios: '3 usuarios',
    trialDays: 14,
    cta: { label: 'Probá 14 días gratis', href: '/register?plan=empresa' },
    ctaNote: '14 días gratis, sin tarjeta.',
    features: [
      'Solo los llamados relevantes para vos',
      'Nichos que otros no ven',
      'Precios de referencia y chat con el pliego',
    ],
  },
  {
    id: 'socio',
    name: 'Socio',
    audience: 'socio',
    tagline: 'Para estudios y consultores con cartera.',
    priceKind: 'fixed',
    monthlyUsd: USD_NET_PRICES.SOCIO_MONTHLY, // 99
    annualUsd: USD_NET_PRICES.SOCIO_ANNUAL, // 990
    empresas: `${SOCIO_INCLUDED_CLIENTS} clientes incluidos`,
    includedClients: SOCIO_INCLUDED_CLIENTS,
    extraClientMonthlyUsd: USD_NET_PRICES.SOCIO_EXTRA, // 15
    billingPlan: 'SOCIO',
    usuarios: '5 usuarios',
    trialDays: 30,
    trialNote: 'Hasta 5 clientes durante la prueba',
    cta: { label: 'Probá 30 días gratis', href: '/register?plan=socio' },
    ctaNote: '30 días gratis, sin tarjeta. Producto completo.',
    features: [
      // The features of the removed free plan, now part of Socio.
      'Tablero con los llamados de todos tus clientes',
      'Alertas por email',
      'Nichos y precios de referencia',
      'Informe mensual con tu marca',
      'Clientes como lectores de su propia empresa',
    ],
    highlight: true,
  },
  {
    id: 'socio-red',
    name: 'Socio Red',
    audience: 'socio',
    tagline: 'Para redes, cámaras y grandes carteras.',
    priceKind: 'from',
    monthlyUsd: 349,
    annualUsd: annualFromMonthly(349), // 3490
    empresas: '25 clientes o más',
    usuarios: 'Usuarios a medida',
    cta: { label: 'Hablemos', href: '/precios#contacto' },
    features: [
      'Todo lo de Socio',
      'Onboarding asistido',
      'Informe sectorial para tu red',
    ],
  },
]

export function getPlan(id: PlanId): Plan {
  const plan = PLANS.find((p) => p.id === id)
  if (!plan) throw new Error(`Unknown plan: ${id}`)
  return plan
}

export const SOCIO_PLAN_IDS: PlanId[] = ['socio', 'socio-red']
export const EMPRESA_PLAN_IDS: PlanId[] = ['empresa']

// The lowest per-month price: the Empresa annual (launch 249 / 12, else 290 / 12).
export const LAUNCH_MONTHLY_EQUIVALENT = monthlyEquivalent(USD_NET_PRICES.EMPRESA_ANNUAL_LAUNCH) // 20.75

/** The headline over the table: the lowest per-month equivalent we charge. */
export function pricingHeadline(launchPrice: boolean): string {
  if (launchPrice) return `Desde USD ${formatUsd(LAUNCH_MONTHLY_EQUIVALENT, { decimals: 2 })}/mes en el anual de lanzamiento.`
  return `Desde USD ${formatUsd(monthlyEquivalent(USD_NET_PRICES.EMPRESA_ANNUAL), { decimals: 2 })}/mes en el plan anual.`
}

export const PRICING_COPY = {
  foundersBadge: LAUNCH_PRICE_LABEL,
  /** Label of the highlighted plan (Socio). */
  highlightLabel: 'Para estudios',
  toggleMonthly: 'Mensual',
  toggleAnnual: 'Anual (2 meses gratis)',
  footnote: `Precios en dólares. No incluyen IVA (${IVA_PERCENT}%). Con tarjeta se cobran en pesos uruguayos, con la cotización del BCU del día del cobro.`,
} as const

export type BillingPeriod = 'monthly' | 'annual'

/** USD with decimals only when needed: 99 → "99", 82.5 → "82,50". */
function usd(amount: number): string {
  return `USD ${formatUsd(amount, { decimals: Number.isInteger(amount) ? 0 : 2 })}`
}

export interface PriceDisplay {
  /** The big number: always per month. */
  main: string
  /** Secondary line (annual total, launch terms…), when there is one. */
  sub: string | null
}

/**
 * The price as shown on a card: the main line is always per month; in the
 * annual period the yearly amount goes on the secondary line. "Desde" plans
 * (Socio Red) show the monthly floor and "anual a convenir" in both periods.
 */
export function planPriceDisplay(plan: Plan, period: BillingPeriod, launchPrice = false): PriceDisplay {
  if (plan.priceKind === 'from') {
    return { main: `desde ${usd(plan.monthlyUsd)}/mes`, sub: 'anual a convenir' }
  }
  if (period === 'monthly') return { main: `${usd(plan.monthlyUsd)}/mes`, sub: null }
  if (launchPrice && plan.launchAnnualUsd !== undefined) {
    return {
      main: `${usd(monthlyEquivalent(plan.launchAnnualUsd))}/mes`,
      sub: `${usd(plan.launchAnnualUsd)} facturados por año · ${LAUNCH_PRICE_LABEL}`,
    }
  }
  return {
    main: `${usd(monthlyEquivalent(plan.annualUsd))}/mes`,
    sub: `${usd(plan.annualUsd)} facturados por año`,
  }
}

/** The companies line, with the per-extra-client price for the period. */
export function planCompaniesLine(plan: Plan, period: BillingPeriod): string {
  if (plan.extraClientMonthlyUsd === undefined) return plan.empresas
  const extra = plan.extraClientMonthlyUsd
  const extraLine =
    period === 'monthly'
      ? `${usd(extra)}/mes por cliente extra`
      : `${usd(extra)}/mes por cliente extra (${usd(extra * 12)}/año)`
  return `${plan.empresas} · ${extraLine}`
}

/**
 * One-line price + trial for an audience card, e.g. "USD 29 + IVA/mes · 14 días
 * gratis, sin tarjeta" or "USD 99 + IVA/mes con 5 clientes · 30 días gratis, sin
 * tarjeta". Derived from the plan, never hardcoded.
 */
export function trialPriceLine(plan: Plan): string {
  const clients = plan.includedClients ? ` con ${plan.includedClients} clientes` : ''
  const trial = plan.trialDays ? ` · ${plan.trialDays} días gratis, sin tarjeta` : ''
  return `USD ${formatUsd(plan.monthlyUsd)} + IVA/mes${clients}${trial}`
}

/**
 * The plan line on /register?plan=…: "Plan elegido: Empresa · 14 días gratis,
 * después USD 29 + IVA/mes". Plans without a trial show their price.
 */
export function registerPlanLine(plan: Plan): string {
  if (plan.trialDays && plan.priceKind !== 'from') {
    return `Plan elegido: ${plan.name} · ${plan.trialDays} días gratis, después USD ${formatUsd(plan.monthlyUsd)} + IVA/mes`
  }
  return `Plan elegido: ${plan.name} · ${planPriceDisplay(plan, 'monthly').main}`
}

/**
 * PAG1.3: the annual card's savings, from the billing catalog (the same line
 * and badge /plan shows): "Equivale a USD 24,17/mes · ahorrás USD 58 por año
 * (2 meses gratis)" and "Ahorrás ~17%". Null for plans priced by agreement.
 */
export function planAnnualSavings(plan: Plan, launchPrice: boolean): { line: string; badge: string; launch: boolean } | null {
  if (!plan.billingPlan || plan.priceKind === 'from') return null
  const s = annualSavings(plan.billingPlan, { launchPrice })
  return { line: annualSavingsLine(s), badge: annualSavingsBadge(s), launch: s.launchPrice }
}
