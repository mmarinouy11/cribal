// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  PLANS,
  getPlan,
  formatUsd,
  annualFromMonthly,
  monthlyEquivalent,
  planPriceLabel,
  LAUNCH_MONTHLY_EQUIVALENT,
  PRICING_COPY,
} from '../pricing'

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

test('headline advertises the launch per-month equivalent', () => {
  assert.equal(PRICING_COPY.headline, 'Desde USD 20,75/mes en el anual de lanzamiento.')
})

test('price labels: free, fixed and "desde"', () => {
  assert.equal(planPriceLabel(getPlan('socio-inicial'), 'monthly'), 'Gratis')
  assert.equal(planPriceLabel(getPlan('socio'), 'monthly'), 'USD 99/mes')
  assert.equal(planPriceLabel(getPlan('socio'), 'annual'), 'USD 990/año')
  assert.equal(planPriceLabel(getPlan('socio-red'), 'monthly'), 'desde USD 349/mes')
  // Empresa annual shows the launch price, not the base 290.
  assert.equal(planPriceLabel(getPlan('empresa'), 'annual'), 'USD 249/año')
})

test('every plan has a CTA pointing at the right destination', () => {
  const byId = Object.fromEntries(PLANS.map((p) => [p.id, p]))
  assert.equal(byId['socio-inicial'].cta.href, '/register?plan=socio-inicial')
  assert.equal(byId['socio'].cta.href, '/register?plan=socio')
  assert.equal(byId['empresa'].cta.href, '/register?plan=empresa')
  assert.ok(byId['socio-red'].cta.href.includes('#contacto'))
})
