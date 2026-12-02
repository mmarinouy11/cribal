// Single source of truth for landing prices. All amounts are USD per month, IVA
// (22%) NOT included. Annual = 10 × monthly ("2 meses gratis"). Copy is Spanish
// (voseo); numbers are concrete. No billing logic lives here — only presentation.

export type PlanId = 'socio-inicial' | 'socio' | 'socio-red' | 'empresa'
export type Audience = 'socio' | 'empresa'

/** How to read the headline price: a fixed amount, "desde", or free. */
export type PriceKind = 'free' | 'fixed' | 'from'

export interface Plan {
  id: PlanId
  name: string
  audience: Audience
  tagline: string
  priceKind: PriceKind
  /** Monthly USD (null for free / custom). */
  monthlyUsd: number | null
  /** Base annual USD = 10 × monthly (null for free / custom). */
  annualUsd: number | null
  /** Launch annual USD override (e.g. Empresa 249), if any. */
  launchAnnualUsd?: number
  empresas: string
  usuarios: string
  trialDays?: number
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

export const PLANS: Plan[] = [
  {
    id: 'socio-inicial',
    name: 'Socio Inicial',
    audience: 'socio',
    tagline: 'Para empezar a gestionar clientes.',
    priceKind: 'free',
    monthlyUsd: null,
    annualUsd: null,
    empresas: 'Hasta 2 clientes',
    usuarios: '1 usuario',
    cta: { label: 'Empezá gratis', href: '/register?plan=socio-inicial' },
    features: [
      'Tablero con los llamados de tus 2 clientes',
      'Alertas por email',
      'Nichos y precios de referencia',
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
    empresas: '5 clientes incluidos · USD 15/mes por cliente extra',
    usuarios: '5 usuarios',
    cta: { label: 'Empezá gratis', href: '/register?plan=socio' },
    ctaNote: 'Empezás gratis y pasás a Socio cuando sumás tu tercera empresa.',
    features: [
      'Todo lo de Socio Inicial',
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
]

export function getPlan(id: PlanId): Plan {
  const plan = PLANS.find((p) => p.id === id)
  if (!plan) throw new Error(`Unknown plan: ${id}`)
  return plan
}

export const SOCIO_PLAN_IDS: PlanId[] = ['socio-inicial', 'socio', 'socio-red']
export const EMPRESA_PLAN_IDS: PlanId[] = ['empresa']

// The lowest per-month price we advertise: the Empresa launch annual (249 / 12).
export const LAUNCH_MONTHLY_EQUIVALENT = monthlyEquivalent(249) // 20.75

export const PRICING_COPY = {
  headline: `Desde USD ${formatUsd(LAUNCH_MONTHLY_EQUIVALENT, { decimals: 2 })}/mes en el anual de lanzamiento.`,
  foundersBadge: 'Socios fundadores: precio de lanzamiento',
  toggleMonthly: 'Mensual',
  toggleAnnual: 'Anual (2 meses gratis)',
  footnote: `Precios en dólares. No incluyen IVA (${IVA_PERCENT}%).`,
} as const

/** Short, display-ready price line for a plan + billing period. */
export function planPriceLabel(plan: Plan, period: 'monthly' | 'annual'): string {
  if (plan.priceKind === 'free') return 'Gratis'
  const prefix = plan.priceKind === 'from' ? 'desde ' : ''
  if (period === 'monthly') {
    return `${prefix}USD ${formatUsd(plan.monthlyUsd as number)}/mes`
  }
  const annual = plan.launchAnnualUsd ?? (plan.annualUsd as number)
  return `${prefix}USD ${formatUsd(annual)}/año`
}
