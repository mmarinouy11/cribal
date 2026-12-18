// Single source of truth for landing prices. All amounts are USD per month, IVA
// (22%) NOT included. Annual = 10 × monthly ("2 meses gratis"). Copy is Spanish
// (voseo); numbers are concrete. No billing logic lives here — only presentation.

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
  /** Monthly USD per client beyond the included ones (annual = 10 ×). */
  extraClientMonthlyUsd?: number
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
    monthlyUsd: 29,
    annualUsd: annualFromMonthly(29), // 290
    launchAnnualUsd: 249,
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
    monthlyUsd: 99,
    annualUsd: annualFromMonthly(99), // 990
    empresas: '5 clientes incluidos',
    includedClients: 5,
    extraClientMonthlyUsd: 15,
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

// The lowest per-month price we advertise: the Empresa launch annual (249 / 12).
export const LAUNCH_MONTHLY_EQUIVALENT = monthlyEquivalent(249) // 20.75

export const PRICING_COPY = {
  headline: `Desde USD ${formatUsd(LAUNCH_MONTHLY_EQUIVALENT, { decimals: 2 })}/mes en el anual de lanzamiento.`,
  foundersBadge: 'Precio de lanzamiento',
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
export function planPriceDisplay(plan: Plan, period: BillingPeriod): PriceDisplay {
  if (plan.priceKind === 'from') {
    return { main: `desde ${usd(plan.monthlyUsd)}/mes`, sub: 'anual a convenir' }
  }
  if (period === 'monthly') return { main: `${usd(plan.monthlyUsd)}/mes`, sub: null }
  if (plan.launchAnnualUsd !== undefined) {
    return {
      main: `${usd(monthlyEquivalent(plan.launchAnnualUsd))}/mes`,
      sub: `${usd(plan.launchAnnualUsd)} el primer año si contratás al terminar la prueba · renueva a ${usd(plan.annualUsd)}`,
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
      : `${usd(monthlyEquivalent(annualFromMonthly(extra)))}/mes por cliente extra (${usd(annualFromMonthly(extra))}/año)`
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
