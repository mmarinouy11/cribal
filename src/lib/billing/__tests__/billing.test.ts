// Run with: npm test (ts-node + Node's built-in test runner).
// PAG1: webhook signature, idempotency, state transitions, start date,
// tenant isolation and the BILLING_ENABLED flag. No database, no network.

import assert from 'node:assert/strict'
import test from 'node:test'
import { signatureManifest, signManifest, verifyMpSignature } from '../signature'
import { parseNotification, processEvent, recordNotification, runBillingJob, type ProcessorDeps } from '../processor'
import { applyPayment, billingJobDecision, type BillingSubRecord, type OrgSubRecord } from '../transitions'
import { parseExternalReference, externalReference, preapprovalInput, subscribeBlock, subscriptionStartDate } from '../start'
import { authorizeBillingManager, billingCompanyId } from '../access'
import { billingConfig } from '../config'
import { chargeAmount, quotePrice } from '../catalog'
import { checkTenantQuery } from '../../db/tenant-guard'
import { startSubscription } from '../service'
import { ActionError } from '../../authz/action-result'
import { ForbiddenError } from '../../authz/errors'
import { fakeMp, memoryRepo } from './fakes'

const DAY = 24 * 60 * 60 * 1000
const NOW = new Date('2027-03-10T15:00:00.000Z')
const ORG = '11111111-1111-4111-8111-111111111111'
const OTHER_ORG = '99999999-9999-4999-8999-999999999999'
const COMPANY = '22222222-2222-4222-8222-222222222222'
const SUB = '33333333-3333-4333-8333-333333333333'
const SECRET = 'test-webhook-secret'

const config = { ...billingConfig({ BILLING_ENABLED: 'true' }), graceDays: 5 }

function sub(over: Partial<BillingSubRecord & { providerSubscriptionId: string | null }> = {}) {
  return {
    id: SUB,
    companyId: COMPANY,
    organizationId: ORG,
    plan: 'EMPRESA' as const,
    period: 'MONTHLY' as const,
    status: 'authorized',
    amount: 35.38,
    currency: 'USD',
    payerEmail: 'pagador@example.com',
    initPoint: null,
    startDate: null,
    nextChargeAt: null,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    canceledAt: null,
    endedAt: null,
    replacesId: null,
    createdAt: new Date(NOW.getTime() - 40 * DAY),
    providerSubscriptionId: 'pre-1',
    ...over,
  }
}

function org(over: Partial<OrgSubRecord> = {}): OrgSubRecord {
  return {
    organizationId: ORG,
    plan: 'EMPRESA',
    status: 'TRIALING',
    trialEndsAt: new Date(NOW.getTime() - DAY),
    billingCycle: null,
    currentPeriodEnd: null,
    activatedAt: null,
    canceledAt: null,
    courtesy: false,
    activationSource: null,
    ...over,
  }
}

function deps(repo: ProcessorDeps['repo'], mp: ProcessorDeps['mp'], at: Date = NOW) {
  const notices: string[] = []
  const invoices: string[] = []
  const d: ProcessorDeps = {
    repo,
    mp,
    config,
    now: () => at,
    notify: async (n) => {
      notices.push(n.kind)
    },
    onPaymentApproved: async (p) => {
      invoices.push(p.id)
    },
  }
  return { d, notices, invoices }
}

function signedHeader(dataId: string, requestId: string, ts = '1742505638683'): string {
  return `ts=${ts},v1=${signManifest(signatureManifest(dataId, requestId, ts), SECRET)}`
}

// ---------------------------------------------------------------------------
// Signature
// ---------------------------------------------------------------------------

test('webhook signature: the manifest Mercado Pago documents, HMAC-SHA256', () => {
  assert.equal(signatureManifest('ABC123', 'req-1', '1700'), 'id:abc123;request-id:req-1;ts:1700;')
  assert.equal(signatureManifest(null, 'req-1', '1700'), 'request-id:req-1;ts:1700;')
  const header = signedHeader('123456', 'req-1')
  assert.equal(verifyMpSignature({ signature: header, requestId: 'req-1', dataId: '123456', secret: SECRET }), true)
})

test('webhook signature: invalid when anything differs or is missing', () => {
  const header = signedHeader('123456', 'req-1')
  assert.equal(verifyMpSignature({ signature: header, requestId: 'req-1', dataId: '999', secret: SECRET }), false)
  assert.equal(verifyMpSignature({ signature: header, requestId: 'req-2', dataId: '123456', secret: SECRET }), false)
  assert.equal(verifyMpSignature({ signature: header, requestId: 'req-1', dataId: '123456', secret: 'other' }), false)
  assert.equal(verifyMpSignature({ signature: header, requestId: 'req-1', dataId: '123456', secret: '' }), false)
  assert.equal(verifyMpSignature({ signature: null, requestId: 'req-1', dataId: '123456', secret: SECRET }), false)
  assert.equal(verifyMpSignature({ signature: 'ts=1,v1=zz', requestId: 'req-1', dataId: '123456', secret: SECRET }), false)
})

// ---------------------------------------------------------------------------
// Idempotency
// ---------------------------------------------------------------------------

const approvedCharge = {
  id: 7001,
  preapproval_id: 'pre-1',
  status: 'processed',
  transaction_amount: 35.38,
  currency_id: 'USD',
  debit_date: NOW.toISOString(),
  payment: { id: 555, status: 'approved', status_detail: 'accredited' },
}

test('the same notification twice: stored once, one payment, one mail, one invoice', async () => {
  const mem = memoryRepo({ subs: [sub()], orgs: [org()] })
  const mp = fakeMp({ authorized: { '7001': approvedCharge } })
  const { d, notices, invoices } = deps(mem.repo, mp.client)
  const body = { id: 98765, type: 'subscription_authorized_payment', action: 'created', data: { id: '7001' } }
  const n = parseNotification(body, {})
  assert.ok(n)
  const first = await recordNotification(mem.repo, n, { body, query: {} })
  const second = await recordNotification(mem.repo, n, { body, query: {} })
  assert.equal(first.duplicate, false)
  assert.equal(second.duplicate, true)
  assert.equal(await processEvent(d, first.id), 'processed')
  assert.equal(await processEvent(d, first.id), 'skipped')
  assert.equal(mem.payments.size, 1)
  assert.deepEqual(notices, ['approved'])
  assert.equal(invoices.length, 1)
})

test('two different notifications about the same charge do not duplicate it either', async () => {
  const mem = memoryRepo({ subs: [sub()], orgs: [org()] })
  const mp = fakeMp({ authorized: { '7001': approvedCharge } })
  const { d, notices } = deps(mem.repo, mp.client)
  for (const id of [1, 2]) {
    const body = { id, type: 'subscription_authorized_payment', action: id === 1 ? 'created' : 'updated', data: { id: '7001' } }
    const ev = await recordNotification(mem.repo, parseNotification(body, {})!, { body, query: {} })
    await processEvent(d, ev.id)
  }
  assert.equal(mem.payments.size, 1)
  assert.deepEqual(notices, ['approved'])
})

// ---------------------------------------------------------------------------
// Transitions
// ---------------------------------------------------------------------------

test('authorized → approved charge → ACTIVE, card-billed, paid one period from the payment', async () => {
  const mem = memoryRepo({ subs: [sub({ status: 'pending' })], orgs: [org({ status: 'TRIALING', trialEndsAt: new Date(NOW.getTime() + 3 * DAY) })] })
  const mp = fakeMp({
    preapprovals: { 'pre-1': { id: 'pre-1', status: 'authorized', next_payment_date: NOW.toISOString() } },
    authorized: { '7001': approvedCharge },
  })
  const { d } = deps(mem.repo, mp.client)
  for (const body of [
    { id: 1, type: 'subscription_preapproval', data: { id: 'pre-1' } },
    { id: 2, type: 'subscription_authorized_payment', data: { id: '7001' } },
  ]) {
    const ev = await recordNotification(mem.repo, parseNotification(body, {})!, { body, query: {} })
    await processEvent(d, ev.id)
  }
  const o = mem.orgs.get(ORG)!
  assert.equal(mem.subs.get(SUB)!.status, 'authorized')
  assert.equal(o.status, 'ACTIVE')
  assert.equal(o.activationSource, 'MERCADOPAGO')
  assert.equal(o.billingCycle, 'MONTHLY')
  assert.equal(o.currentPeriodEnd?.toISOString(), '2027-04-10T15:00:00.000Z')
})

test('rejected charge: access until the period end + grace days, then the job sets EXPIRED', () => {
  const periodEnd = new Date('2027-03-08T15:00:00.000Z')
  const active = org({ status: 'ACTIVE', activationSource: 'MERCADOPAGO', currentPeriodEnd: periodEnd })
  const out = applyPayment(sub({ currentPeriodEnd: periodEnd }), active, null, {
    providerPaymentId: '7002',
    status: 'rejected',
    amount: 35.38,
    currency: 'USD',
    paidAt: null,
    failureReason: 'cc_rejected_insufficient_amount',
  }, 5, NOW)
  assert.equal(out.org, null)
  const notice = out.notices[0]
  assert.equal(notice.kind, 'rejected')
  assert.equal(notice.kind === 'rejected' && notice.accessUntil?.toISOString(), '2027-03-13T15:00:00.000Z')
  // Within the grace days: still ACTIVE; after them: EXPIRED.
  const live = [sub({ currentPeriodEnd: periodEnd })]
  assert.equal(billingJobDecision(active, live, 5, new Date('2027-03-12T15:00:00.000Z')).action, null)
  const after = billingJobDecision(active, live, 5, new Date('2027-03-13T15:00:00.000Z'))
  assert.equal(after.action, 'expire')
  assert.equal(after.org?.status, 'EXPIRED')
})

test('cancelled: ACTIVE until the period end, then CANCELED', async () => {
  const periodEnd = new Date('2027-03-20T15:00:00.000Z')
  const mem = memoryRepo({
    subs: [sub({ currentPeriodEnd: periodEnd })],
    orgs: [org({ status: 'ACTIVE', activationSource: 'MERCADOPAGO', currentPeriodEnd: periodEnd })],
  })
  const mp = fakeMp({ preapprovals: { 'pre-1': { id: 'pre-1', status: 'cancelled' } } })
  const { d, notices } = deps(mem.repo, mp.client)
  const body = { id: 3, type: 'subscription_preapproval', data: { id: 'pre-1' } }
  await processEvent(d, (await recordNotification(mem.repo, parseNotification(body, {})!, { body, query: {} })).id)
  assert.equal(mem.subs.get(SUB)!.cancelAtPeriodEnd, true)
  assert.deepEqual(notices, ['cancelled'])

  await runBillingJob(d)
  assert.equal(mem.orgs.get(ORG)!.status, 'ACTIVE')

  const later = deps(mem.repo, mp.client, new Date(periodEnd.getTime() + 60 * 1000))
  const summary = await runBillingJob(later.d)
  assert.equal(summary.canceled, 1)
  assert.equal(mem.orgs.get(ORG)!.status, 'CANCELED')
  assert.ok(mem.subs.get(SUB)!.endedAt)
})

test('the job never touches a manual activation', () => {
  const past = new Date(NOW.getTime() - 30 * DAY)
  for (const source of ['MANUAL', null]) {
    const manual = org({ status: 'ACTIVE', activationSource: source, currentPeriodEnd: past })
    assert.deepEqual(billingJobDecision(manual, [sub({ status: 'cancelled', cancelAtPeriodEnd: true })], 5, NOW).action, null)
    assert.deepEqual(billingJobDecision(manual, [sub()], 5, NOW).action, null)
  }
})

test('trial whose card subscription started: the job activates it, paid up to the start date', () => {
  const start = new Date(NOW.getTime() - DAY)
  const out = billingJobDecision(org({ status: 'TRIALING', trialEndsAt: start }), [sub({ startDate: start })], 5, NOW)
  assert.equal(out.action, 'activate')
  assert.equal(out.org?.status, 'ACTIVE')
  assert.equal(out.org?.activationSource, 'MERCADOPAGO')
  assert.equal(out.org?.currentPeriodEnd?.toISOString(), start.toISOString())
  // Not yet started, or a pending checkout: nothing.
  assert.equal(billingJobDecision(org(), [sub({ startDate: new Date(NOW.getTime() + DAY) })], 5, NOW).action, null)
  assert.equal(billingJobDecision(org(), [sub({ status: 'pending', startDate: start })], 5, NOW).action, null)
})

// ---------------------------------------------------------------------------
// Start date
// ---------------------------------------------------------------------------

test('start_date: the trial or courtesy end while it runs, the paid period end, else now', () => {
  const trialEnd = new Date('2027-03-04T02:59:59.000Z')
  const before = new Date('2027-02-20T12:00:00.000Z')
  assert.equal(subscriptionStartDate({ status: 'TRIALING', trialEndsAt: trialEnd, currentPeriodEnd: null }, before), trialEnd)
  assert.equal(subscriptionStartDate({ status: 'TRIALING', trialEndsAt: trialEnd, currentPeriodEnd: null }, NOW), null)
  const paid = new Date(NOW.getTime() + 10 * DAY)
  assert.equal(subscriptionStartDate({ status: 'ACTIVE', trialEndsAt: null, currentPeriodEnd: paid }, NOW), paid)
  assert.equal(subscriptionStartDate({ status: 'EXPIRED', trialEndsAt: trialEnd, currentPeriodEnd: null }, before), null)

  const quote = quotePrice('EMPRESA', 'MONTHLY', config)
  const body = preapprovalInput({ quote, charge: chargeAmount(quote.gross, 'UYU', { rate: 43.512, date: '2026-12-16' }), payerEmail: 'a@b.uy', reference: externalReference(COMPANY, SUB), startDate: trialEnd, backUrl: 'https://cribal.uy/plan?mp=return' })
  assert.equal(body.auto_recurring.start_date, trialEnd.toISOString())
  // PAG1.2: charged in UYU, USD 35.38 × 43.512.
  assert.equal(body.auto_recurring.transaction_amount, 1539.45)
  assert.equal(body.auto_recurring.currency_id, 'UYU')
  assert.equal(body.auto_recurring.frequency, 1)
  assert.equal(body.status, 'pending')
  assert.equal(body.external_reference, `${COMPANY}:${SUB}`)
  assert.equal(preapprovalInput({ quote: quotePrice('SOCIO', 'ANNUAL', config), charge: chargeAmount(1207.8, 'USD', null), payerEmail: 'a@b.uy', reference: 'x', startDate: null, backUrl: 'u' }).auto_recurring.frequency, 12)
  assert.deepEqual(parseExternalReference(`${COMPANY}:${SUB}`), { companyId: COMPANY, billingSubscriptionId: SUB })
  assert.equal(parseExternalReference('nope'), null)
})

test('one live or pending subscription at a time', () => {
  const recent = new Date(NOW.getTime() - 60 * 60 * 1000)
  assert.deepEqual(subscribeBlock([{ id: 'a', status: 'authorized', cancelAtPeriodEnd: false, createdAt: recent }], NOW), { kind: 'live', id: 'a' })
  assert.deepEqual(subscribeBlock([{ id: 'b', status: 'pending', cancelAtPeriodEnd: false, createdAt: recent }], NOW), { kind: 'pending', id: 'b' })
  // An abandoned checkout (over a day old) or a cancelled one no longer blocks.
  assert.equal(subscribeBlock([{ id: 'c', status: 'pending', cancelAtPeriodEnd: false, createdAt: new Date(NOW.getTime() - 2 * DAY) }], NOW), null)
  assert.equal(subscribeBlock([{ id: 'd', status: 'cancelled', cancelAtPeriodEnd: true, createdAt: recent }], NOW), null)
})

// ---------------------------------------------------------------------------
// Tenant isolation
// ---------------------------------------------------------------------------

const principal = {
  userId: 'u1',
  platformRole: 'USER' as const,
  memberships: [{ organizationId: ORG, role: 'OWNER' as const, scope: 'ALL' as const, assignedCompanyIds: [] }],
  companyAccesses: [],
}

test("tenant isolation: only the organization's OWNER/ADMIN manages its billing", () => {
  assert.doesNotThrow(() => authorizeBillingManager(principal, ORG, false))
  assert.throws(() => authorizeBillingManager(principal, OTHER_ORG, false), ForbiddenError)
  assert.throws(() => authorizeBillingManager(principal, ORG, true), ForbiddenError)
  const member = { ...principal, memberships: [{ ...principal.memberships[0], role: 'MEMBER' as const }] }
  assert.throws(() => authorizeBillingManager(member, ORG, false), ForbiddenError)
  // A subscription is always recorded under one of the organization's own companies.
  assert.equal(billingCompanyId('company-of-another-org', [COMPANY]), COMPANY)
  assert.equal(billingCompanyId(null, []), null)
})

test('tenant isolation: billing rows cannot be listed without a company filter', () => {
  for (const model of ['BillingSubscription', 'BillingPayment']) {
    assert.equal(checkTenantQuery({ model, operation: 'findMany', args: { where: { organizationId: ORG } }, unscoped: false }).ok, false)
    assert.equal(checkTenantQuery({ model, operation: 'findMany', args: { where: { companyId: undefined } }, unscoped: false }).ok, false)
    assert.equal(checkTenantQuery({ model, operation: 'findMany', args: { where: { companyId: { in: [COMPANY] } } }, unscoped: false }).ok, true)
  }
  assert.equal(checkTenantQuery({ model: 'BillingWebhookEvent', operation: 'findMany', args: { where: {} }, unscoped: false }).ok, true)
})

// ---------------------------------------------------------------------------
// BILLING_ENABLED
// ---------------------------------------------------------------------------

test('BILLING_ENABLED=false: no subscription can be created (before any database or Mercado Pago call)', async () => {
  const mp = fakeMp()
  const disabled = { ...config, enabled: false }
  await assert.rejects(
    startSubscription({ mp: mp.client, config: disabled, now: NOW, siteUrl: 'https://cribal.uy', currentRate: async () => ({ ok: false, reason: 'none', last: null }) }, {
      organizationId: ORG,
      companyId: COMPANY,
      period: 'MONTHLY',
      payerEmail: 'a@b.uy',
    }),
    (error: unknown) => error instanceof ActionError && /todavía no está disponible/.test(error.message)
  )
  assert.equal(billingConfig({}).enabled, false)
  assert.equal(billingConfig({ BILLING_ENABLED: 'true' }).enabled, true)
})

// PAG1.4: the sandbox payer and Mercado Pago's refusals.
test('payer: sandbox uses MP_TEST_PAYER_EMAIL; production the Cribal user\'s e-mail; sandbox without it → clear error', async () => {
  const { mpPayerEmail, MISSING_TEST_PAYER_MESSAGE } = await import('../service')
  const sandbox = billingConfig({ MP_ENV: 'sandbox', MP_TEST_PAYER_EMAIL: ' test_user_123@testuser.com ' })
  assert.equal(mpPayerEmail(sandbox, 'duena@empresa.uy'), 'test_user_123@testuser.com')
  const production = billingConfig({ MP_ENV: 'production', MP_TEST_PAYER_EMAIL: 'test_user_123@testuser.com' })
  assert.equal(mpPayerEmail(production, 'duena@empresa.uy'), 'duena@empresa.uy')
  assert.throws(
    () => mpPayerEmail(billingConfig({ MP_ENV: 'sandbox' }), 'duena@empresa.uy'),
    (error: unknown) => error instanceof ActionError && error.message === MISSING_TEST_PAYER_MESSAGE
  )
  assert.equal(MISSING_TEST_PAYER_MESSAGE, 'Falta MP_TEST_PAYER_EMAIL para probar en sandbox.')
})

test('a 400 from Mercado Pago shows its message; 5xx and network errors keep "probá de nuevo"', async () => {
  const { subscribeFailureMessage, MP_UNAVAILABLE_MESSAGE } = await import('../service')
  const { MpApiError } = await import('../mp-client')
  const refused = new MpApiError(400, {
    message: 'Both payer and collector must be real or test users',
    error: 'bad_request',
    status: 400,
    cause: [{ code: 'payer_collector_mismatch', description: 'Both payer and collector must be real or test users' }],
  })
  assert.equal(subscribeFailureMessage(refused), 'Mercado Pago rechazó la suscripción: Both payer and collector must be real or test users')
  assert.equal(subscribeFailureMessage(new MpApiError(422, {})), 'Mercado Pago rechazó la suscripción.')
  assert.equal(subscribeFailureMessage(new MpApiError(503, { message: 'Service unavailable' })), MP_UNAVAILABLE_MESSAGE)
  assert.equal(subscribeFailureMessage(new Error('The operation was aborted due to timeout')), MP_UNAVAILABLE_MESSAGE)
})

test('sandbox sign-up without MP_TEST_PAYER_EMAIL fails before touching Mercado Pago', async () => {
  const mp = fakeMp()
  await assert.rejects(
    startSubscription(
      { mp: mp.client, config: { ...config, mpEnv: 'sandbox', testPayerEmail: null }, now: NOW, siteUrl: 'https://cribal.uy', currentRate: async () => ({ ok: false, reason: 'none', last: null }) },
      { organizationId: ORG, companyId: COMPANY, period: 'MONTHLY', payerEmail: 'duena@empresa.uy' }
    ),
    (error: unknown) => error instanceof ActionError
  )
  assert.equal(mp.updates.length, 0)
})
