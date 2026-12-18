// PAG1: how Mercado Pago's state moves Cribal's, pure. Three inputs: a
// preapproval (the card subscription), an authorized payment (one charge) and
// the daily job. The organization's Subscription stays the access state; it is
// only touched for card-billed organizations (activationSource MERCADOPAGO), or
// to activate a trial / courtesy one whose card subscription has started.
// Manual activations (MANUAL, or null before PAG1) are never touched.

import type { BillingCycle, PlanCode, SubscriptionStatus } from '@prisma/client'
import { addBillingPeriod } from '@/lib/subscriptions/admin-ops'
import type { MpAuthorizedPayment, MpPreapproval } from './mp-client'
import { isLive } from './start'

const MS_PER_DAY = 24 * 60 * 60 * 1000

export const MERCADOPAGO = 'MERCADOPAGO'
export const MANUAL = 'MANUAL'

export interface BillingSubRecord {
  id: string
  companyId: string
  organizationId: string
  plan: PlanCode
  period: BillingCycle
  status: string
  amount: number
  currency: string
  payerEmail: string
  initPoint: string | null
  startDate: Date | null
  nextChargeAt: Date | null
  currentPeriodEnd: Date | null
  cancelAtPeriodEnd: boolean
  canceledAt: Date | null
  endedAt: Date | null
  replacesId: string | null
  createdAt: Date
  /** PAG1.2: the USD price per charge (VAT included) and the rate behind `amount`. */
  amountUsd?: number | null
  lastFxRate?: number | null
  lastFxDate?: Date | null
}

export interface OrgSubRecord {
  organizationId: string
  plan: PlanCode
  status: SubscriptionStatus
  trialEndsAt: Date | null
  billingCycle: BillingCycle | null
  currentPeriodEnd: Date | null
  activatedAt: Date | null
  canceledAt: Date | null
  courtesy: boolean
  activationSource: string | null
}

export type SubPatch = Partial<
  Pick<
    BillingSubRecord,
    'status' | 'amount' | 'nextChargeAt' | 'currentPeriodEnd' | 'cancelAtPeriodEnd' | 'canceledAt' | 'endedAt'
  >
>
export type OrgPatch = Partial<
  Pick<OrgSubRecord, 'plan' | 'status' | 'billingCycle' | 'currentPeriodEnd' | 'activatedAt' | 'canceledAt' | 'activationSource'>
>

/** What the mails (and logs) are told about. */
export type BillingNotice =
  | {
      kind: 'approved'
      subscriptionId: string
      paymentProviderId: string
      amount: number
      currency: string
      paidAt: Date
      periodEnd: Date
      /** PAG1.2: the USD price and the BCU rate of a peso charge. */
      amountUsd?: number | null
      fxRate?: number | null
      fxDate?: Date | null
    }
  | { kind: 'rejected'; subscriptionId: string; paymentProviderId: string; amount: number; currency: string; reason: string; accessUntil: Date | null }
  | { kind: 'cancelled'; subscriptionId: string; accessUntil: Date | null }

function date(value: string | null | undefined): Date | null {
  if (!value) return null
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? null : d
}

export function addDays(d: Date, days: number): Date {
  return new Date(d.getTime() + days * MS_PER_DAY)
}

function later(a: Date | null, b: Date | null): Date | null {
  if (!a) return b
  if (!b) return a
  return a.getTime() >= b.getTime() ? a : b
}

// ---------------------------------------------------------------------------
// Preapproval
// ---------------------------------------------------------------------------

export interface PreapprovalOutcome {
  sub: SubPatch
  notices: BillingNotice[]
}

/**
 * A preapproval as Mercado Pago returns it now. authorized → authorized (the
 * card is on file; access starts with the first approved charge, or at the
 * start date — see billingJobDecision). cancelled / paused → ends at the
 * period end (cancelAtPeriodEnd). `replaced`: a plan change superseded it (no
 * "cancelled" mail then).
 */
export function applyPreapproval(sub: BillingSubRecord, mp: MpPreapproval, now: Date, replaced = false): PreapprovalOutcome {
  const status = mp.status || sub.status
  const patch: SubPatch = {}
  const notices: BillingNotice[] = []
  if (status !== sub.status) patch.status = status
  const next = date(mp.next_payment_date)
  if (next && next.getTime() !== sub.nextChargeAt?.getTime()) patch.nextChargeAt = next
  const amount = mp.auto_recurring?.transaction_amount
  if (typeof amount === 'number' && amount > 0 && amount !== sub.amount) patch.amount = amount

  if ((status === 'cancelled' || status === 'paused') && !sub.cancelAtPeriodEnd) {
    patch.cancelAtPeriodEnd = true
    patch.canceledAt = sub.canceledAt ?? now
    if (sub.status === 'authorized' && !replaced) {
      notices.push({ kind: 'cancelled', subscriptionId: sub.id, accessUntil: sub.currentPeriodEnd ?? sub.startDate })
    }
  }
  if (status === 'authorized' && sub.cancelAtPeriodEnd && sub.status === 'paused') {
    // Resumed on Mercado Pago.
    patch.cancelAtPeriodEnd = false
    patch.canceledAt = null
  }
  return { sub: patch, notices }
}

// ---------------------------------------------------------------------------
// Charges
// ---------------------------------------------------------------------------

export interface PaymentRecord {
  providerPaymentId: string
  status: 'approved' | 'rejected' | 'pending' | 'refunded'
  amount: number
  currency: string
  paidAt: Date | null
  failureReason: string | null
  /** PAG1.2: on approved peso charges, the USD price and the BCU rate it was converted with. */
  amountUsd?: number | null
  fxRate?: number | null
  fxDate?: Date | null
}

/** One charge of a preapproval, as Cribal records it. */
export function paymentFromAuthorized(
  ap: MpAuthorizedPayment,
  fallback: Pick<BillingSubRecord, 'amount' | 'currency' | 'amountUsd' | 'lastFxRate' | 'lastFxDate'>,
  now: Date
): PaymentRecord {
  const paymentStatus = ap.payment?.status ?? ''
  const status: PaymentRecord['status'] =
    paymentStatus === 'approved'
      ? 'approved'
      : paymentStatus === 'refunded' || paymentStatus === 'charged_back'
        ? 'refunded'
        : paymentStatus === 'rejected' || paymentStatus === 'cancelled' || ap.status === 'recycling' || ap.status === 'cancelled'
          ? 'rejected'
          : 'pending'
  const currency = ap.currency_id || fallback.currency
  const withFx = status === 'approved' && currency !== 'USD' && fallback.amountUsd != null && fallback.lastFxRate != null
  return {
    providerPaymentId: String(ap.id),
    status,
    amount: typeof ap.transaction_amount === 'number' ? ap.transaction_amount : fallback.amount,
    currency,
    amountUsd: withFx ? fallback.amountUsd : null,
    fxRate: withFx ? fallback.lastFxRate : null,
    fxDate: withFx ? fallback.lastFxDate ?? null : null,
    paidAt: status === 'approved' ? (date(ap.debit_date) ?? date(ap.last_modified) ?? now) : null,
    failureReason:
      status === 'rejected'
        ? ap.payment?.status_detail || ap.rejection_code || (ap.status === 'recycling' ? 'reintentando el cobro' : 'rechazado')
        : null,
  }
}

export interface PaymentOutcome {
  sub: SubPatch
  /** Null: the organization's access is left as it is. */
  org: OrgPatch | null
  notices: BillingNotice[]
}

/**
 * A charge changed. approved (and it was not before): the period runs from the
 * payment date; the organization is ACTIVE, card-billed. rejected: nothing
 * changes yet — access lasts until the period end + grace days (the job).
 * The same state twice does nothing (idempotent).
 */
export function applyPayment(
  sub: BillingSubRecord,
  org: OrgSubRecord | null,
  previousStatus: string | null,
  payment: PaymentRecord,
  graceDays: number,
  now: Date
): PaymentOutcome {
  if (previousStatus === payment.status) return { sub: {}, org: null, notices: [] }
  if (payment.status === 'approved') {
    const paidAt = payment.paidAt ?? now
    const end = later(addBillingPeriod(paidAt, sub.period), sub.currentPeriodEnd) as Date
    const wasCardActive = org?.status === 'ACTIVE' && org.activationSource === MERCADOPAGO
    return {
      sub: { currentPeriodEnd: end, nextChargeAt: later(sub.nextChargeAt, end) },
      org: {
        status: 'ACTIVE',
        plan: sub.plan,
        billingCycle: sub.period,
        currentPeriodEnd: later(end, wasCardActive ? org?.currentPeriodEnd ?? null : null),
        activationSource: MERCADOPAGO,
        activatedAt: wasCardActive ? org?.activatedAt ?? now : now,
        canceledAt: null,
      },
      notices: [
        {
          kind: 'approved',
          subscriptionId: sub.id,
          paymentProviderId: payment.providerPaymentId,
          amount: payment.amount,
          currency: payment.currency,
          paidAt,
          periodEnd: end,
          amountUsd: payment.amountUsd ?? null,
          fxRate: payment.fxRate ?? null,
          fxDate: payment.fxDate ?? null,
        },
      ],
    }
  }
  if (payment.status === 'rejected') {
    const base = org?.status === 'ACTIVE' ? org.currentPeriodEnd : null
    const from = later(base, sub.currentPeriodEnd) ?? sub.startDate ?? now
    return {
      sub: {},
      org: null,
      notices: [
        {
          kind: 'rejected',
          subscriptionId: sub.id,
          paymentProviderId: payment.providerPaymentId,
          amount: payment.amount,
          currency: payment.currency,
          reason: payment.failureReason ?? 'rechazado',
          accessUntil: addDays(from, graceDays),
        },
      ],
    }
  }
  return { sub: {}, org: null, notices: [] }
}

// ---------------------------------------------------------------------------
// Daily job
// ---------------------------------------------------------------------------

export type JobAction = 'activate' | 'expire' | 'cancel'

export interface JobOutcome {
  action: JobAction | null
  org: OrgPatch | null
  subs: { id: string; patch: SubPatch }[]
}

const NOTHING: JobOutcome = { action: null, org: null, subs: [] }

/**
 * Once a day, per organization with card subscriptions:
 *  - a trial / courtesy whose card subscription has started (authorized,
 *    start date reached) becomes ACTIVE, paid up to the start date (so the
 *    grace days run while the first charge lands);
 *  - card-billed and nothing live any more (cancelled / paused) once the
 *    period is over → CANCELED;
 *  - card-billed, live, unpaid past the period end + grace days → EXPIRED.
 * Manual activations are never touched.
 */
export function billingJobDecision(
  org: OrgSubRecord,
  subs: readonly BillingSubRecord[],
  graceDays: number,
  now: Date
): JobOutcome {
  const live = subs.filter(isLive)
  if (org.activationSource !== MERCADOPAGO) {
    if (org.status !== 'TRIALING') return NOTHING
    const started = live
      .filter((s) => s.startDate && s.startDate.getTime() <= now.getTime())
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]
    if (!started?.startDate) return NOTHING
    return {
      action: 'activate',
      org: {
        status: 'ACTIVE',
        plan: started.plan,
        billingCycle: started.period,
        currentPeriodEnd: started.startDate,
        activatedAt: now,
        activationSource: MERCADOPAGO,
        canceledAt: null,
      },
      subs: started.currentPeriodEnd ? [] : [{ id: started.id, patch: { currentPeriodEnd: started.startDate } }],
    }
  }
  if (org.status !== 'ACTIVE' || !org.currentPeriodEnd) return NOTHING
  const periodEnd = org.currentPeriodEnd.getTime()
  if (live.length === 0 && periodEnd <= now.getTime()) {
    return {
      action: 'cancel',
      org: { status: 'CANCELED', canceledAt: now },
      subs: subs
        .filter((s) => s.cancelAtPeriodEnd && !s.endedAt && s.status !== 'pending')
        .map((s) => ({ id: s.id, patch: { endedAt: now } })),
    }
  }
  if (live.length > 0 && addDays(org.currentPeriodEnd, graceDays).getTime() <= now.getTime()) {
    return { action: 'expire', org: { status: 'EXPIRED' }, subs: [] }
  }
  return NOTHING
}
