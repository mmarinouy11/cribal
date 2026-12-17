// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { formatMoney, PriceUnavailableError, quotePrice, uyuNetPrices, withVat } from '../catalog'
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

test('UYU: prices from BILLING_UYU_*; missing → PriceUnavailableError (no exchange-rate conversion)', () => {
  const uyu = { ...usd, currency: 'UYU' as const }
  assert.throws(() => quotePrice('EMPRESA', 'MONTHLY', uyu, { env: {} }), PriceUnavailableError)
  const env = {
    BILLING_UYU_EMPRESA_MONTHLY: '1200',
    BILLING_UYU_EMPRESA_ANNUAL: '12000',
    BILLING_UYU_SOCIO_MONTHLY: '4000',
    BILLING_UYU_SOCIO_ANNUAL: '40000',
    BILLING_UYU_SOCIO_EXTRA: '600',
  }
  assert.equal(uyuNetPrices(env)?.EMPRESA_ANNUAL_LAUNCH, 12000)
  const q = quotePrice('EMPRESA', 'MONTHLY', uyu, { env })
  assert.deepEqual([q.currency, q.gross], ['UYU', 1464])
})

test('formatMoney', () => {
  assert.equal(formatMoney(35.38, 'USD'), 'USD 35,38')
  assert.equal(formatMoney(1464, 'UYU'), '$ 1.464,00')
})
