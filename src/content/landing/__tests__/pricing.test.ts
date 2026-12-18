// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  registerPlanLine,
  PLANS,
  getPlan,
  formatUsd,
  annualFromMonthly,
  monthlyEquivalent,
  planPriceDisplay,
  planCompaniesLine,
  LAUNCH_MONTHLY_EQUIVALENT,
  PRICING_COPY,
  planAnnualSavings,
  pricingHeadline,
} from '../pricing'
import { annualSavings, quotePrice, USD_NET_PRICES } from '@/lib/billing/catalog'

test('annual price is 10× the monthly price (two months free)', () => {
  assert.equal(annualFromMonthly(99), 990)
  assert.equal(annualFromMonthly(29), 290)
  assert.equal(annualFromMonthly(349), 3490)
  assert.equal(getPlan('socio').annualUsd, 990)
  assert.equal(getPlan('empresa').annualUsd, 290)
  assert.equal(getPlan('socio-red').annualUsd, 3490)
})

test('Empresa launch annual is 249 → 20,75/month equivalent', () => {
  assert.equal(getPlan('empresa').launchAnnualUsd, 249)
  assert.equal(monthlyEquivalent(249), 20.75)
  assert.equal(LAUNCH_MONTHLY_EQUIVALENT, 20.75)
  assert.equal(formatUsd(249 / 12, { decimals: 2 }), '20,75')
})

test('formatUsd uses "." for thousands and "," for decimals', () => {
  assert.equal(formatUsd(3490), '3.490')
  assert.equal(formatUsd(990), '990')
  assert.equal(formatUsd(20.75, { decimals: 2 }), '20,75')
})

test('headline: the launch per-month equivalent only with the launch price', () => {
  assert.equal(pricingHeadline(true), 'Desde USD 20,75/mes en el anual de lanzamiento.')
  assert.equal(pricingHeadline(false), 'Desde USD 24,17/mes en el plan anual.')
})

test('one source: the landing numbers are the billing catalog ones', () => {
  assert.equal(getPlan('empresa').monthlyUsd, USD_NET_PRICES.EMPRESA_MONTHLY)
  assert.equal(getPlan('empresa').annualUsd, quotePrice('EMPRESA', 'ANNUAL', { vatRate: 0, launchPrice: false }).net)
  assert.equal(getPlan('empresa').launchAnnualUsd, quotePrice('EMPRESA', 'ANNUAL', { vatRate: 0, launchPrice: true }).net)
  assert.equal(getPlan('socio').annualUsd, quotePrice('SOCIO', 'ANNUAL', { vatRate: 0, launchPrice: false }).net)
  // Annual extras as charged: 12 × USD 15.
  assert.equal(quotePrice('SOCIO', 'ANNUAL', { vatRate: 0, launchPrice: false }, { clients: 6 }).net, 990 + 12 * 15)
})

test('annual savings: base 290 → USD 24,17/mes, USD 58 (2 meses gratis), ~17%; launch 249 → 3,4 meses, ~28%', () => {
  assert.deepEqual(planAnnualSavings(getPlan('empresa'), false), {
    line: 'Equivale a USD 24,17/mes · ahorrás USD 58 por año (2 meses gratis)',
    badge: 'Ahorrás ~17%',
    launch: false,
  })
  assert.deepEqual(planAnnualSavings(getPlan('empresa'), true), {
    line: 'Equivale a USD 20,75/mes · ahorrás USD 99 por año (3,4 meses gratis)',
    badge: 'Ahorrás ~28%',
    launch: true,
  })
  assert.deepEqual(planAnnualSavings(getPlan('socio'), true), {
    line: 'Equivale a USD 82,50/mes · ahorrás USD 198 por año (2 meses gratis)',
    badge: 'Ahorrás ~17%',
    launch: false,
  })
  assert.equal(planAnnualSavings(getPlan('socio-red'), false), null)
  // Socio with extras saves the same USD 198 a year (extras are 12 × monthly).
  assert.equal(annualSavings('SOCIO', { launchPrice: false }, { clients: 8 }).savedNet, 198)
})

test('the big price is always per month; the annual total goes on the secondary line', () => {
  assert.deepEqual(planPriceDisplay(getPlan('socio'), 'monthly'), { main: 'USD 99/mes', sub: null })
  assert.deepEqual(planPriceDisplay(getPlan('socio'), 'annual'), {
    main: 'USD 82,50/mes',
    sub: 'USD 990 facturados por año',
  })
  assert.deepEqual(planPriceDisplay(getPlan('empresa'), 'monthly'), { main: 'USD 29/mes', sub: null })
  assert.deepEqual(planPriceDisplay(getPlan('empresa'), 'annual'), {
    main: 'USD 24,17/mes',
    sub: 'USD 290 facturados por año',
  })
  assert.deepEqual(planPriceDisplay(getPlan('empresa'), 'annual', true), {
    main: 'USD 20,75/mes',
    sub: 'USD 249 facturados por año · Precio de lanzamiento',
  })
  for (const plan of PLANS) {
    for (const period of ['monthly', 'annual'] as const) {
      assert.ok(planPriceDisplay(plan, period).main.endsWith('/mes'), `${plan.id} ${period}`)
    }
  }
})

test('Socio Red: "desde USD 349/mes" + "anual a convenir" in both periods', () => {
  for (const period of ['monthly', 'annual'] as const) {
    assert.deepEqual(planPriceDisplay(getPlan('socio-red'), period), {
      main: 'desde USD 349/mes',
      sub: 'anual a convenir',
    })
  }
})

test('extra clients: USD 15/mes monthly; annual as charged, USD 15/mes (USD 180/año)', () => {
  assert.equal(planCompaniesLine(getPlan('socio'), 'monthly'), '5 clientes incluidos · USD 15/mes por cliente extra')
  assert.equal(
    planCompaniesLine(getPlan('socio'), 'annual'),
    '5 clientes incluidos · USD 15/mes por cliente extra (USD 180/año)'
  )
  assert.equal(planCompaniesLine(getPlan('empresa'), 'annual'), '1 empresa')
})

test('founders badge reads "Precio de lanzamiento"', () => {
  assert.equal(PRICING_COPY.foundersBadge, 'Precio de lanzamiento')
})

test('every plan has a CTA pointing at the right destination', () => {
  const byId = Object.fromEntries(PLANS.map((p) => [p.id, p]))
  assert.equal(byId['socio'].cta.href, '/register?plan=socio')
  assert.equal(byId['empresa'].cta.href, '/register?plan=empresa')
  assert.ok(byId['socio-red'].cta.href.includes('#contacto'))
})

test('three plans in order Empresa, Socio (highlighted), Socio Red — none free', () => {
  assert.deepEqual(
    PLANS.map((p) => p.id),
    ['empresa', 'socio', 'socio-red']
  )
  assert.equal(PRICING_COPY.highlightLabel, 'Para estudios')
  assert.deepEqual(
    PLANS.filter((p) => p.highlight).map((p) => p.id),
    ['socio']
  )
  for (const plan of PLANS) assert.ok(plan.monthlyUsd > 0, `${plan.id} has a price`)
})

test('Socio: 30-day trial with up to 5 clients, no card', () => {
  const socio = getPlan('socio')
  assert.equal(socio.trialDays, 30)
  assert.equal(socio.trialNote, 'Hasta 5 clientes durante la prueba')
  assert.deepEqual(socio.cta, { label: 'Probá 30 días gratis', href: '/register?plan=socio' })
  assert.equal(socio.ctaNote, '30 días gratis, sin tarjeta. Producto completo.')
})

test('register plan line comes from pricing.ts', () => {
  assert.equal(registerPlanLine(getPlan('empresa')), 'Plan elegido: Empresa · 14 días gratis, después USD 29 + IVA/mes')
  assert.equal(registerPlanLine(getPlan('socio-red')), 'Plan elegido: Socio Red · desde USD 349/mes')
})
