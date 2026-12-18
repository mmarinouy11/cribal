// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { convertCharge, round2, withVat } from '../catalog'
import type { BillingConfig } from '../config'
import {
  chargeChangePct,
  fxUpdateDecision,
  fxUpdateWindowHours,
  runFxAmountUpdate,
  targetGrossUsd,
  type FxUpdateDeps,
  type FxUpdateSave,
  type FxUpdateTarget,
} from '../fx-update'
import { MpApiError, type MpClient, type MpPreapproval } from '../mp-client'
import { paymentFromAuthorized } from '../transitions'
import { approvedChargeLine } from '@/lib/email/billing'
import type { CurrentRate } from '@/lib/fx/rates'

const config = { enabled: true, currency: 'UYU', priceCurrency: 'USD', vatRate: 0.22, launchPrice: false, graceDays: 5 } as BillingConfig
const NOW = new Date('2026-12-17T09:00:00Z') // 06:00 Montevideo
const HOUR = 3_600_000
const in_ = (hours: number) => new Date(NOW.getTime() + hours * HOUR).toISOString()

test('conversion: round2(USD with VAT × rate), concrete cases', () => {
  assert.equal(convertCharge(35.38, 43.512), 1539.45) // 1539.454…
  assert.equal(convertCharge(120.78, 43.512), 5255.38) // 5255.379…
  assert.equal(convertCharge(303.78, 40.1234), 12188.69) // 12188.686…
  assert.equal(convertCharge(withVat(29, 0.22), 1), 35.38)
  assert.equal(round2(1.005 * 1000) / 1000, 1.005)
})

test('decision: inside the window updates; outside, past or unknown dates do not; same amount → no change', () => {
  const base = { now: NOW, windowHours: 48, currentAmount: 1500, newAmount: 1539.45 }
  assert.deepEqual(fxUpdateDecision({ ...base, nextPaymentDate: in_(24) }), { action: 'update', from: 1500, to: 1539.45 })
  assert.deepEqual(fxUpdateDecision({ ...base, nextPaymentDate: in_(48) }), { action: 'update', from: 1500, to: 1539.45 })
  assert.deepEqual(fxUpdateDecision({ ...base, nextPaymentDate: in_(49) }), { action: 'skip', reason: 'outside_window' })
  assert.deepEqual(fxUpdateDecision({ ...base, nextPaymentDate: in_(-1) }), { action: 'skip', reason: 'past' })
  assert.deepEqual(fxUpdateDecision({ ...base, nextPaymentDate: null }), { action: 'skip', reason: 'no_next_payment' })
  assert.deepEqual(fxUpdateDecision({ ...base, currentAmount: 1539.45, nextPaymentDate: in_(5) }), { action: 'same', amount: 1539.45 })
  assert.equal(fxUpdateWindowHours({}), 48)
  assert.equal(fxUpdateWindowHours({ BILLING_FX_UPDATE_WINDOW_HOURS: '72' }), 72)
})

function target(over: Partial<FxUpdateTarget> = {}): FxUpdateTarget {
  return {
    id: 'sub-1',
    organizationId: 'org-1',
    providerSubscriptionId: 'pre-1',
    plan: 'EMPRESA',
    period: 'MONTHLY',
    currency: 'UYU',
    amount: 1500,
    amountUsd: 35.38,
    clientsNow: 1,
    lastFxRate: null,
    ...over,
  }
}

test('Socio: the USD price follows the current clients (extras); Empresa keeps its stored price', () => {
  assert.deepEqual(targetGrossUsd(target({ plan: 'SOCIO', amountUsd: 120.78, clientsNow: 7 }), config), { gross: 157.38, clients: 7 })
  assert.deepEqual(targetGrossUsd(target({ plan: 'SOCIO', amountUsd: 157.38, clientsNow: 4 }), config), { gross: 120.78, clients: 4 })
  // A launch-price annual keeps USD 303,78 even with the launch price off now.
  assert.deepEqual(targetGrossUsd(target({ period: 'ANNUAL', amountUsd: 303.78 }), config), { gross: 303.78, clients: null })
  assert.deepEqual(targetGrossUsd(target({ amountUsd: null }), config), { gross: 35.38, clients: null })
})

function harness(opts: {
  targets: FxUpdateTarget[]
  preapprovals: Record<string, MpPreapproval>
  rate?: CurrentRate
  rejectPut?: boolean
}) {
  const puts: { id: string; amount: number | undefined; currency: string | undefined }[] = []
  const saves: { id: string; data: FxUpdateSave }[] = []
  const failures: string[] = []
  const blocked: string[] = []
  const noRate: CurrentRate[] = []
  let reject = opts.rejectPut ?? false
  const mp: MpClient = {
    async createPreapproval() {
      throw new Error('not used')
    },
    async getPreapproval(id) {
      return opts.preapprovals[id]
    },
    async updatePreapproval(id, patch) {
      if (reject) throw new MpApiError(400, { message: 'Cannot modify amount', status: 400 })
      puts.push({ id, amount: patch.auto_recurring?.transaction_amount, currency: patch.auto_recurring?.currency_id })
      return opts.preapprovals[id]
    },
    async getAuthorizedPayment() {
      throw new Error('not used')
    },
    async getPayment() {
      throw new Error('not used')
    },
  }
  const deps: FxUpdateDeps = {
    now: NOW,
    windowHours: 48,
    maxChangePct: 10,
    config,
    mp,
    currentRate: async () => opts.rate ?? { ok: true, rate: { date: '2026-12-16', rate: 43.512, series: 'USD_INTERBANK_BUY' } },
    alertNoRate: async (d) => void noRate.push(d),
    targets: async () => opts.targets,
    save: async (id, data) => void saves.push({ id, data }),
    alertFailure: async (t, detail) => void failures.push(`${t.id}: ${detail}`),
    alertBlocked: async (t, detail) => void blocked.push(`${t.id}: ${detail}`),
  }
  return { deps, puts, saves, failures, blocked, noRate, accept: () => (reject = false) }
}

const pre = (id: string, next: string, amount: number): MpPreapproval => ({
  id,
  status: 'authorized',
  next_payment_date: next,
  auto_recurring: { transaction_amount: amount, currency_id: 'UYU', frequency: 1, frequency_type: 'months' },
})

test('job: inside the window → PUT with the new amount and the rate saved; outside → untouched', async () => {
  const h = harness({
    targets: [target(), target({ id: 'sub-2', providerSubscriptionId: 'pre-2', period: 'ANNUAL', amountUsd: 353.8 })],
    preapprovals: { 'pre-1': pre('pre-1', in_(30), 1500), 'pre-2': pre('pre-2', in_(24 * 20), 15000) },
  })
  const result = await runFxAmountUpdate(h.deps)
  assert.deepEqual(h.puts, [{ id: 'pre-1', amount: 1539.45, currency: 'UYU' }])
  assert.equal(h.saves.length, 1)
  assert.deepEqual(h.saves[0], {
    id: 'sub-1',
    data: { amount: 1539.45, amountUsd: 35.38, clients: null, lastFxRate: 43.512, lastFxDate: new Date('2026-12-16T00:00:00Z'), lastAmountUpdateAt: NOW },
  })
  assert.deepEqual([result.updated, result.skipped, result.failed], [1, 1, 0])
})

test('job: an annual subscription inside the window is updated the same way', async () => {
  const h = harness({
    targets: [target({ period: 'ANNUAL', amountUsd: 353.8 })],
    preapprovals: { 'pre-1': pre('pre-1', in_(10), 15000) },
  })
  await runFxAmountUpdate(h.deps)
  assert.deepEqual(h.puts, [{ id: 'pre-1', amount: convertCharge(353.8, 43.512), currency: 'UYU' }])
})

test('job: the same amount → no PUT (the rate is still recorded)', async () => {
  const h = harness({ targets: [target()], preapprovals: { 'pre-1': pre('pre-1', in_(30), 1539.45) } })
  const result = await runFxAmountUpdate(h.deps)
  assert.equal(h.puts.length, 0)
  assert.equal(result.unchanged, 1)
  assert.equal(h.saves[0].data.amount, 1539.45)
})

test('job: Socio with extras → 7 clients = USD 157,38 × rate', async () => {
  const h = harness({
    targets: [target({ plan: 'SOCIO', amountUsd: 120.78, clientsNow: 7, amount: 5255.38 })],
    preapprovals: { 'pre-1': pre('pre-1', in_(30), 5255.38) },
  })
  await runFxAmountUpdate(h.deps)
  assert.deepEqual(h.puts, [{ id: 'pre-1', amount: convertCharge(157.38, 43.512), currency: 'UYU' }])
  assert.equal(h.saves[0].data.clients, 7)
  assert.equal(h.saves[0].data.amountUsd, 157.38)
})

test('job: no usable rate (last one > 5 days) → no amount touched, admin alerted', async () => {
  const stale: CurrentRate = { ok: false, reason: 'stale', last: { date: '2026-12-10', rate: 43.1, series: 'USD_INTERBANK_BUY' } }
  const h = harness({ targets: [target()], preapprovals: { 'pre-1': pre('pre-1', in_(30), 1500) }, rate: stale })
  const result = await runFxAmountUpdate(h.deps)
  assert.equal(h.puts.length, 0)
  assert.equal(h.saves.length, 0)
  assert.deepEqual(h.noRate, [stale])
  assert.equal(result.rate, null)
})

test('job: Mercado Pago rejects the PUT → alert with the full response, nothing saved, retried next run', async () => {
  const h = harness({ targets: [target()], preapprovals: { 'pre-1': pre('pre-1', in_(30), 1500) }, rejectPut: true })
  const first = await runFxAmountUpdate(h.deps)
  assert.equal(first.failed, 1)
  assert.equal(h.saves.length, 0)
  assert.equal(h.failures.length, 1)
  assert.match(h.failures[0], /sub-1: 400 \{"message":"Cannot modify amount","status":400\}/)
  h.accept()
  const second = await runFxAmountUpdate(h.deps)
  assert.equal(second.updated, 1)
  assert.deepEqual(h.puts, [{ id: 'pre-1', amount: 1539.45, currency: 'UYU' }])
})

test('job: subscriptions charged in USD are left alone', async () => {
  const h = harness({ targets: [target({ currency: 'USD' })], preapprovals: {} })
  const result = await runFxAmountUpdate(h.deps)
  assert.deepEqual([result.checked, h.puts.length], [0, 0])
})

test('payments: an approved peso charge records the USD price and rate; the mail line shows them', () => {
  const sub = { amount: 1539.45, currency: 'UYU', amountUsd: 35.38, lastFxRate: 43.512, lastFxDate: new Date('2026-12-16T00:00:00Z') }
  const approved = paymentFromAuthorized(
    { id: 77, preapproval_id: 'pre-1', status: 'processed', transaction_amount: 1539.45, currency_id: 'UYU', payment: { status: 'approved' } },
    sub,
    NOW
  )
  assert.deepEqual([approved.amountUsd, approved.fxRate, approved.fxDate], [35.38, 43.512, sub.lastFxDate])
  const rejected = paymentFromAuthorized({ id: 78, preapproval_id: 'pre-1', status: 'recycling', payment: { status: 'rejected' } }, sub, NOW)
  assert.equal(rejected.amountUsd, null)
  assert.equal(
    approvedChargeLine({ plan: 'EMPRESA', amount: 1539.45, currency: 'UYU', amountUsd: 35.38, fxRate: 43.512, fxDate: sub.lastFxDate }),
    'Plan Empresa · USD 35,38 (IVA incl.) · cotización BCU 16/12 $ 43,512 · cobrado $ 1.539,45'
  )
  assert.equal(approvedChargeLine({ plan: 'EMPRESA', amount: 35.38, currency: 'USD' }), null)
})

// PAG1.3: the cap on how much an amount may move (BILLING_FX_MAX_CHANGE_PCT, default 10).
const rateOf = (value: number, date = '2026-12-18'): CurrentRate => ({ ok: true, rate: { date, rate: value, series: 'USD_INTERBANK_BUY' } })

test('cap: a rate of 415.72 after 41.572 (×10) → no PUT, amount kept, admin alerted', async () => {
  const current = convertCharge(35.38, 41.572) // 1470.82
  const h = harness({
    targets: [target({ amount: current, lastFxRate: 41.572 })],
    preapprovals: { 'pre-1': pre('pre-1', in_(30), current) },
    rate: rateOf(415.72),
  })
  const result = await runFxAmountUpdate(h.deps)
  assert.equal(h.puts.length, 0)
  assert.equal(h.saves.length, 0)
  assert.equal(result.blocked, 1)
  assert.equal(h.blocked.length, 1)
  assert.match(h.blocked[0], /sub-1: 1470\.82 → 14708\.17 UYU \(900\.0% > 10%/)
})

test('cap: a 3% move is applied', async () => {
  const current = convertCharge(35.38, 41.572)
  const h = harness({
    targets: [target({ amount: current, lastFxRate: 41.572 })],
    preapprovals: { 'pre-1': pre('pre-1', in_(30), current) },
    rate: rateOf(42.819), // +3%
  })
  const result = await runFxAmountUpdate(h.deps)
  assert.deepEqual(h.puts, [{ id: 'pre-1', amount: convertCharge(35.38, 42.819), currency: 'UYU' }])
  assert.deepEqual([result.updated, result.blocked], [1, 0])
})

test('cap: Socio extras do not count — 5 → 8 clients (+37%) at the same rate is applied; only the rate share is capped', async () => {
  const current = convertCharge(120.78, 41.572)
  const socio = target({ plan: 'SOCIO', amount: current, amountUsd: 120.78, lastFxRate: 41.572, clientsNow: 8 })
  const h = harness({ targets: [socio], preapprovals: { 'pre-1': pre('pre-1', in_(30), current) }, rate: rateOf(41.572) })
  await runFxAmountUpdate(h.deps)
  assert.deepEqual(h.puts, [{ id: 'pre-1', amount: convertCharge(withVat(99 + 3 * 15, 0.22), 41.572), currency: 'UYU' }])
  assert.equal(chargeChangePct(socio, current, 99999, 41.572), 0)
  // The rate jumping 20% is still blocked for Socio.
  const jump = harness({ targets: [socio], preapprovals: { 'pre-1': pre('pre-1', in_(30), current) }, rate: rateOf(49.886) })
  const result = await runFxAmountUpdate(jump.deps)
  assert.deepEqual([jump.puts.length, result.blocked], [0, 1])
})
