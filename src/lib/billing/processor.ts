// PAG1: Mercado Pago notifications and the daily billing job. A notification
// is stored once (providerEventId unique), answered right away and processed
// after: the body is never trusted — the resource is fetched again from the
// API and the pure transitions (transitions.ts) decide. Processing is
// idempotent (charges upserted by their id; a state seen twice does nothing),
// so a retried notification or a re-run of the job changes nothing.

import type { BillingConfig } from './config'
import type { MpClient, MpPreapproval } from './mp-client'
import type { BillingRepo } from './repo'
import {
  applyPayment,
  applyPreapproval,
  billingJobDecision,
  paymentFromAuthorized,
  type BillingNotice,
  type BillingSubRecord,
  type JobAction,
  type SubPatch,
} from './transitions'
import type { ApprovedPayment } from './invoice'

const TAG = '[CRIBAL][BILLING]'
/** Unprocessed notifications are retried by the job for this long. */
const RETRY_WINDOW_MS = 3 * 24 * 60 * 60 * 1000

export interface ProcessorDeps {
  repo: BillingRepo
  mp: MpClient
  config: BillingConfig
  now: () => Date
  /** Mails / alerts for a state change (mails.ts). */
  notify: (notice: BillingNotice, sub: BillingSubRecord) => Promise<void>
  onPaymentApproved: (payment: ApprovedPayment) => Promise<void>
}

export interface Notification {
  providerEventId: string
  type: string
  dataId: string
}

type Query = Record<string, string | undefined>
type Obj = Record<string, unknown>

function isObj(value: unknown): value is Obj {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function str(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return null
}

/** The notification a webhook call carries (body and query string), or null. */
export function parseNotification(body: unknown, query: Query): Notification | null {
  const b = isObj(body) ? body : {}
  const data = isObj(b.data) ? b.data : {}
  const type = str(b.type) ?? str(query.type) ?? str(b.topic) ?? str(query.topic)
  const dataId = str(data.id) ?? str(query['data.id']) ?? str(query.id) ?? str(b.resource)
  if (!type || !dataId) return null
  const providerEventId = str(b.id) ?? [type, dataId, str(b.action) ?? '', str(b.date_created) ?? ''].join(':')
  return { providerEventId, type, dataId }
}

/** Store a notification once. Returns its id and whether it was already there. */
export async function recordNotification(
  repo: BillingRepo,
  notification: Notification,
  payload: unknown
): Promise<{ id: string; duplicate: boolean }> {
  return repo.recordEvent({ providerEventId: notification.providerEventId, type: notification.type, payload })
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function dispatch(deps: ProcessorDeps, notices: BillingNotice[], sub: BillingSubRecord): Promise<void> {
  for (const notice of notices) {
    try {
      await deps.notify(notice, sub)
    } catch (error) {
      console.error(`${TAG} No se pudo avisar ${notice.kind} sub=${sub.id}: ${errorText(error)}`)
    }
  }
}

/** A preapproval changed: re-read it and apply. */
export async function syncPreapproval(deps: ProcessorDeps, preapprovalId: string): Promise<boolean> {
  const sub = await deps.repo.findSubscriptionByProviderId(preapprovalId)
  if (!sub) {
    console.warn(`${TAG} preapproval desconocido ${preapprovalId}`)
    return false
  }
  await applyPreapprovalChange(deps, sub, preapprovalId, await deps.mp.getPreapproval(preapprovalId))
  return true
}

/**
 * The one place a preapproval's state is applied to Cribal (webhook, sync and
 * job alike): the pure transition, the write, the plan-change follow-up and
 * the notices. A state already applied yields an empty patch: idempotent.
 */
async function applyPreapprovalChange(
  deps: ProcessorDeps,
  sub: BillingSubRecord,
  preapprovalId: string,
  mp: MpPreapproval
): Promise<SubPatch> {
  const now = deps.now()
  const outcome = applyPreapproval(sub, mp, now, await deps.repo.isReplaced(sub.id))
  await deps.repo.updateSubscription(sub.id, outcome.sub)
  if (outcome.sub.status) {
    console.log(`${TAG} preapproval ${preapprovalId} ${sub.status}→${outcome.sub.status} sub=${sub.id} org=${sub.organizationId}`)
  }
  if (outcome.sub.status === 'authorized' && sub.status !== 'authorized' && sub.replacesId) {
    await endReplacedSubscription(deps, sub.replacesId, now)
  }
  await dispatch(deps, outcome.notices, { ...sub, ...outcome.sub })
  return outcome.sub
}

export interface SyncResult {
  subscriptionId: string
  preapprovalId: string | null
  mpStatus: string | null
  /** Cribal's status before and after (after = before in a dry run with no change). */
  from: string
  to: string
  /** Fields that changed (or would change, in a dry run). */
  changes: (keyof SubPatch)[]
  applied: boolean
}

/**
 * PAG1.5: the webhook's backup. Fetch the subscription's preapproval from the
 * Mercado Pago API and apply exactly what its notification would (same code
 * path). Idempotent. `apply: false` computes the change without writing.
 */
export async function syncSubscriptionFromMp(
  deps: ProcessorDeps,
  subscriptionId: string,
  options: { apply?: boolean } = {}
): Promise<SyncResult | null> {
  const apply = options.apply ?? true
  const sub = await deps.repo.findSubscription(subscriptionId)
  if (!sub) return null
  const preapprovalId = await deps.repo.providerId(sub.id)
  if (!preapprovalId) {
    console.log(`${TAG} sync sub=${sub.id} preapproval=— (sin preapproval en Mercado Pago)`)
    return { subscriptionId: sub.id, preapprovalId: null, mpStatus: null, from: sub.status, to: sub.status, changes: [], applied: false }
  }
  const mp = await deps.mp.getPreapproval(preapprovalId)
  const from = sub.status
  const patch = apply
    ? await applyPreapprovalChange(deps, sub, preapprovalId, mp)
    : applyPreapproval(sub, mp, deps.now(), await deps.repo.isReplaced(sub.id)).sub
  const to = patch.status ?? from
  const changes = Object.keys(patch) as (keyof SubPatch)[]
  console.log(
    `${TAG} sync sub=${sub.id} preapproval=${preapprovalId} mp_status=${mp.status} → estado_cribal=${to}${changes.length ? ` (${apply ? '' : 'dry-run: '}${changes.join(', ')})` : ' (sin cambios)'}`
  )
  return { subscriptionId: sub.id, preapprovalId, mpStatus: mp.status, from, to, changes, applied: apply }
}

/**
 * Plan change: the new subscription was authorized, so the one it replaces is
 * cancelled on Mercado Pago (no further charges) and ends at its period end —
 * the new one starts charging exactly then. No "cancelled" mail.
 */
async function endReplacedSubscription(deps: ProcessorDeps, replacedId: string, now: Date): Promise<void> {
  const old = await deps.repo.findSubscription(replacedId)
  if (!old || old.cancelAtPeriodEnd) return
  const providerId = await deps.repo.providerId(old.id)
  if (providerId) await deps.mp.updatePreapproval(providerId, { status: 'cancelled' })
  await deps.repo.updateSubscription(old.id, { status: 'cancelled', cancelAtPeriodEnd: true, canceledAt: now })
  console.log(`${TAG} cambio de plan: sub=${old.id} termina al fin de su período org=${old.organizationId}`)
}

/** A charge changed: re-read it, record it and apply. */
export async function syncAuthorizedPayment(deps: ProcessorDeps, authorizedPaymentId: string): Promise<boolean> {
  const ap = await deps.mp.getAuthorizedPayment(authorizedPaymentId)
  const sub = ap.preapproval_id ? await deps.repo.findSubscriptionByProviderId(ap.preapproval_id) : null
  if (!sub) {
    console.warn(`${TAG} cobro ${authorizedPaymentId} de un preapproval desconocido ${ap.preapproval_id}`)
    return false
  }
  const now = deps.now()
  const payment = paymentFromAuthorized(ap, sub, now)
  const previous = await deps.repo.paymentStatus(payment.providerPaymentId)
  const org = await deps.repo.organization(sub.organizationId)
  const outcome = applyPayment(sub, org, previous, payment, deps.config.graceDays, now)
  const saved = await deps.repo.savePayment(sub, payment)
  await deps.repo.updateSubscription(sub.id, outcome.sub)
  if (outcome.org) await deps.repo.updateOrganization(sub.organizationId, outcome.org)
  if (previous !== payment.status) {
    console.log(
      `${TAG} cobro ${payment.providerPaymentId} ${previous ?? 'nuevo'}→${payment.status} sub=${sub.id} org=${sub.organizationId} ${payment.currency} ${payment.amount}`
    )
  }
  if (payment.status === 'approved' && previous !== 'approved') {
    try {
      await deps.onPaymentApproved({ id: saved.id, companyId: sub.companyId, amount: payment.amount, currency: payment.currency })
    } catch (error) {
      console.error(`${TAG} onPaymentApproved falló payment=${saved.id}: ${errorText(error)}`)
    }
  }
  await dispatch(deps, outcome.notices, { ...sub, ...outcome.sub })
  return true
}

/** Process one stored notification (no-op once processed). */
export async function processEvent(deps: ProcessorDeps, eventId: string): Promise<'processed' | 'skipped' | 'failed'> {
  const event = await deps.repo.getEvent(eventId)
  if (!event || event.processedAt) return 'skipped'
  const payload = isObj(event.payload) ? event.payload : {}
  const notification = parseNotification(payload.body, isObj(payload.query) ? (payload.query as Query) : {})
  try {
    if (!notification) {
      await deps.repo.markEvent(event.id, { processedAt: deps.now(), error: 'notificación sin tipo o id' })
      return 'skipped'
    }
    let known = true
    if (notification.type === 'subscription_preapproval' || notification.type === 'preapproval') {
      known = await syncPreapproval(deps, notification.dataId)
    } else if (notification.type === 'subscription_authorized_payment' || notification.type === 'authorized_payment') {
      known = await syncAuthorizedPayment(deps, notification.dataId)
    }
    // Other types (payment, plans…) are covered by the authorized payment notices.
    await deps.repo.markEvent(event.id, { processedAt: deps.now(), error: known ? null : 'recurso desconocido' })
    return 'processed'
  } catch (error) {
    // Left unprocessed: the daily job retries it.
    await deps.repo.markEvent(event.id, { processedAt: null, error: errorText(error).slice(0, 500) })
    console.error(`${TAG} Error procesando notificación ${event.id} (${event.type}): ${errorText(error)}`)
    return 'failed'
  }
}

export interface BillingJobSummary {
  /** PAG1.5: subscriptions whose state changed when re-read from Mercado Pago. */
  synced: number
  retried: number
  activated: number
  expired: number
  canceled: number
  errors: number
}

/**
 * Daily: re-read every pending or authorized subscription from Mercado Pago
 * (the webhook's backup, PAG1.5), retry unprocessed notifications, then per card-billed organization
 * apply billingJobDecision (activate at the start date, EXPIRED after the
 * grace days, CANCELED at the period end). Manual activations untouched.
 */
export async function runBillingJob(deps: ProcessorDeps): Promise<BillingJobSummary> {
  const summary: BillingJobSummary = { synced: 0, retried: 0, activated: 0, expired: 0, canceled: 0, errors: 0 }
  const now = deps.now()
  for (const id of await deps.repo.syncableSubscriptionIds()) {
    try {
      const result = await syncSubscriptionFromMp(deps, id)
      if (result && result.changes.length > 0) summary.synced++
    } catch (error) {
      summary.errors++
      console.error(`${TAG} sync sub=${id}: ${errorText(error)}`)
    }
  }
  for (const id of await deps.repo.pendingEventIds(new Date(now.getTime() - RETRY_WINDOW_MS))) {
    const result = await processEvent(deps, id)
    if (result === 'processed') summary.retried++
    if (result === 'failed') summary.errors++
  }
  const counters: Record<JobAction, keyof BillingJobSummary> = { activate: 'activated', expire: 'expired', cancel: 'canceled' }
  for (const organizationId of await deps.repo.billedOrganizationIds()) {
    try {
      const org = await deps.repo.organization(organizationId)
      if (!org) continue
      const subs = await deps.repo.organizationSubscriptions(organizationId)
      const decision = billingJobDecision(org, subs, deps.config.graceDays, now)
      if (!decision.action) continue
      for (const s of decision.subs) await deps.repo.updateSubscription(s.id, s.patch)
      if (decision.org) await deps.repo.updateOrganization(organizationId, decision.org)
      summary[counters[decision.action]]++
      console.log(`${TAG} job org=${organizationId} ${decision.action}`)
    } catch (error) {
      summary.errors++
      console.error(`${TAG} job org=${organizationId}: ${errorText(error)}`)
    }
  }
  return summary
}
