// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { billingConfig } from '../config'
import { syncSubscriptionFromMp, type ProcessorDeps } from '../processor'
import type { BillingSubRecord } from '../transitions'
import { fakeMp, memoryRepo } from './fakes'

const NOW = new Date('2027-02-20T12:00:00Z')
const PRE = '523327643e8042c59ac7a0e551c4bd95'

function pending(over: Partial<BillingSubRecord & { providerSubscriptionId: string | null }> = {}) {
  return {
    id: 'sub-1',
    companyId: 'company-1',
    organizationId: 'org-1',
    plan: 'EMPRESA' as const,
    period: 'MONTHLY' as const,
    status: 'pending',
    amount: 1470.82,
    currency: 'UYU',
    payerEmail: 'duena@empresa.uy',
    initPoint: 'https://sandbox.mercadopago.com.uy/subscriptions/checkout?preapproval_id=' + PRE,
    startDate: new Date('2027-03-04T03:00:00Z'),
    nextChargeAt: null,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    canceledAt: null,
    endedAt: null,
    replacesId: null,
    createdAt: new Date('2027-02-20T11:50:00Z'),
    providerSubscriptionId: PRE,
    ...over,
  }
}

function deps(repo: ReturnType<typeof memoryRepo>, mp: ReturnType<typeof fakeMp>) {
  const notices: string[] = []
  const d: ProcessorDeps = {
    repo: repo.repo,
    mp: mp.client,
    config: { ...billingConfig({ BILLING_ENABLED: 'true' }), graceDays: 5 },
    now: () => NOW,
    notify: async (n) => void notices.push(n.kind),
    onPaymentApproved: async () => undefined,
  }
  return { d, notices }
}

const authorized = {
  id: PRE,
  status: 'authorized',
  next_payment_date: '2027-03-04T03:00:00.000-03:00',
  auto_recurring: { transaction_amount: 1470.82, currency_id: 'UYU', frequency: 1, frequency_type: 'months' as const },
}

test('sync: pending in Cribal, authorized on Mercado Pago (no webhook) → authorized, with the next charge', async () => {
  const repo = memoryRepo({ subs: [pending()] })
  const mp = fakeMp({ preapprovals: { [PRE]: authorized } })
  const { d } = deps(repo, mp)
  const result = await syncSubscriptionFromMp(d, 'sub-1')
  assert.deepEqual(
    { from: result?.from, to: result?.to, mpStatus: result?.mpStatus, applied: result?.applied },
    { from: 'pending', to: 'authorized', mpStatus: 'authorized', applied: true }
  )
  assert.equal(repo.subs.get('sub-1')?.status, 'authorized')
  assert.equal(repo.subs.get('sub-1')?.nextChargeAt?.toISOString(), '2027-03-04T06:00:00.000Z')
})

test('sync: idempotent — a second run changes nothing and notifies nothing', async () => {
  const repo = memoryRepo({ subs: [pending()] })
  const mp = fakeMp({ preapprovals: { [PRE]: authorized } })
  const { d, notices } = deps(repo, mp)
  await syncSubscriptionFromMp(d, 'sub-1')
  const before = JSON.stringify(repo.subs.get('sub-1'))
  const second = await syncSubscriptionFromMp(d, 'sub-1')
  assert.deepEqual(second?.changes, [])
  assert.equal(second?.to, 'authorized')
  assert.equal(JSON.stringify(repo.subs.get('sub-1')), before)
  assert.deepEqual(notices, [])
  assert.equal(mp.updates.length, 0)
})

test('sync: a dry run reports the change without writing', async () => {
  const repo = memoryRepo({ subs: [pending()] })
  const mp = fakeMp({ preapprovals: { [PRE]: authorized } })
  const { d } = deps(repo, mp)
  const result = await syncSubscriptionFromMp(d, 'sub-1', { apply: false })
  assert.equal(result?.to, 'authorized')
  assert.equal(result?.applied, false)
  assert.ok(result?.changes.includes('status'))
  assert.equal(repo.subs.get('sub-1')?.status, 'pending')
})

test('sync: unknown subscription → null; no preapproval yet → nothing to do', async () => {
  const repo = memoryRepo({ subs: [pending({ id: 'sub-2', providerSubscriptionId: null })] })
  const { d } = deps(repo, fakeMp())
  assert.equal(await syncSubscriptionFromMp(d, 'missing'), null)
  const result = await syncSubscriptionFromMp(d, 'sub-2')
  assert.deepEqual([result?.preapprovalId, result?.changes.length], [null, 0])
})

test('throttle: a pending checkout is synced after a minute, then at most every 30 s', async () => {
  const { shouldSyncPending } = await import('../sync')
  const created = new Date('2027-02-20T12:00:00Z')
  const at = (s: number) => new Date(created.getTime() + s * 1000)
  const sub = { status: 'pending', providerSubscriptionId: PRE, createdAt: created }
  assert.equal(shouldSyncPending(sub, at(59), undefined), false)
  assert.equal(shouldSyncPending(sub, at(60), undefined), true)
  assert.equal(shouldSyncPending(sub, at(80), at(60).getTime()), false)
  assert.equal(shouldSyncPending(sub, at(90), at(60).getTime()), true)
  assert.equal(shouldSyncPending({ ...sub, status: 'authorized' }, at(600), undefined), false)
  assert.equal(shouldSyncPending({ ...sub, providerSubscriptionId: null }, at(600), undefined), false)
})

test('daily job: re-reads pending and authorized subscriptions first (webhook backup)', async () => {
  const { runBillingJob } = await import('../processor')
  const repo = memoryRepo({ subs: [pending(), pending({ id: 'sub-x', status: 'cancelled', providerSubscriptionId: 'pre-x' })] })
  const mp = fakeMp({ preapprovals: { [PRE]: authorized } })
  const { d } = deps(repo, mp)
  const summary = await runBillingJob(d)
  assert.equal(summary.synced, 1)
  assert.equal(repo.subs.get('sub-1')?.status, 'authorized')
  assert.equal(repo.subs.get('sub-x')?.status, 'cancelled')
})
