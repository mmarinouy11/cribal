// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { chargeAmount, formatMoney, quotePrice, withVat } from '../catalog'
import { billingConfig } from '../config'

const usd = { currency: 'USD' as const, vatRate: 0.22, launchPrice: false }

test('VAT 22% rounded to cents: the plan cases', () => {
  assert.equal(withVat(29, 0.22), 35.38)
  assert.equal(withVat(249, 0.22), 303.78)
  assert.equal(withVat(99, 0.22), 120.78)
  assert.equal(withVat(15, 0.22), 18.3)
})

test('EMPRESA: monthly 29 → 35.38; annual 290, or 249 → 303.78 with the launch price', () => {
  assert.equal(quotePrice('EMPRESA', 'MONTHLY', usd).gross, 35.38)
  assert.equal(quotePrice('EMPRESA', 'ANNUAL', usd).net, 290)
  const launch = quotePrice('EMPRESA', 'ANNUAL', { ...usd, launchPrice: true })
  assert.deepEqual([launch.net, launch.gross, launch.launchPrice], [249, 303.78, true])
  // The launch flag never touches the monthly price.
  assert.equal(quotePrice('EMPRESA', 'MONTHLY', { ...usd, launchPrice: true }).gross, 35.38)
})

test('SOCIO: 99 + max(0, clients − 5) × 15 per month (+ VAT); annual 990 + extras × 15 × 12', () => {
  assert.equal(quotePrice('SOCIO', 'MONTHLY', usd, { clients: 3 }).gross, 120.78)
  assert.equal(quotePrice('SOCIO', 'MONTHLY', usd, { clients: 5 }).gross, 120.78)
  const seven = quotePrice('SOCIO', 'MONTHLY', usd, { clients: 7 })
  assert.deepEqual([seven.net, seven.extraClients, seven.gross], [129, 2, 157.38])
  const annual = quotePrice('SOCIO', 'ANNUAL', usd, { clients: 6 })
  assert.deepEqual([annual.net, annual.gross], [990 + 180, withVat(1170, 0.22)])
})

test('VAT rate is configurable', () => {
  assert.equal(quotePrice('EMPRESA', 'MONTHLY', { ...usd, vatRate: 0 }).gross, 29)
  assert.equal(billingConfig({ BILLING_VAT_RATE: '0.1' }).vatRate, 0.1)
  assert.equal(billingConfig({}).vatRate, 0.22)
})

test('PAG1.2: prices stay in USD whatever the billing currency; charging in UYU converts USD with VAT × rate', () => {
  assert.equal(quotePrice('EMPRESA', 'MONTHLY', usd).currency, 'USD')
  assert.equal(billingConfig({}).currency, 'UYU')
  assert.equal(billingConfig({ BILLING_CURRENCY: 'USD' }).currency, 'USD')
  assert.deepEqual(chargeAmount(35.38, 'UYU', { rate: 43.512, date: '2026-12-16' }), {
    currency: 'UYU',
    amount: 1539.45,
    fx: { rate: 43.512, date: '2026-12-16' },
  })
  assert.deepEqual(chargeAmount(35.38, 'USD', null), { currency: 'USD', amount: 35.38, fx: null })
  assert.throws(() => chargeAmount(35.38, 'UYU', null))
})

test('formatMoney', () => {
  assert.equal(formatMoney(35.38, 'USD'), 'USD 35,38')
  assert.equal(formatMoney(1464, 'UYU'), '$ 1.464,00')
})

test('PAG1.3: the peso note follows the selected period, with that period\'s total', async () => {
  const { confirmChargeNote } = await import('../display')
  const fx = { rate: 41.572, date: '2026-12-17' }
  const monthly = chargeAmount(35.38, 'UYU', fx)
  const annual = chargeAmount(withVat(290, 0.22), 'UYU', fx)
  assert.equal(
    confirmChargeNote(monthly, 35.38, false, 'MONTHLY'),
    'Con la cotización de hoy serían $ 1.470,82 por mes (USD 35,38 × cotización BCU del 17/12: $ 41,572). Antes de cada cobro recalculamos el monto en pesos con la cotización vigente.'
  )
  assert.match(confirmChargeNote(annual, 353.8, false, 'ANNUAL'), /^Con la cotización de hoy serían \$ 14\.708,17 por año \(USD 353,80 × /)
  assert.match(confirmChargeNote(annual, 353.8, true, 'ANNUAL'), /^Hoy se cobran \$ 14\.708,17 \(USD 353,80 × cotización BCU del 17\/12: \$ 41,572\)\. Antes de cada cobro/)
})
