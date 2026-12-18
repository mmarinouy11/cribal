// PAG1: the rules of a new card subscription, pure. Which plan an organization
// may subscribe to, when the first charge happens (never before the trial /
// courtesy / paid period it already has), what goes to Mercado Pago, and
// whether another subscription is already in the way.

import type { BillingCycle, OrgKind, SubscriptionStatus } from '@prisma/client'
import type { MpPreapprovalInput } from './mp-client'
import { PERIOD_LABEL, PLAN_LABEL, type BillingPlan, type ChargeAmount, type PriceQuote } from './catalog'

/** The organization's access state, as far as the start of a subscription goes. */
export interface OrgSubscriptionFacts {
  status: SubscriptionStatus
  trialEndsAt: Date | null
  currentPeriodEnd: Date | null
}

/** The card plan for an organization: EMPRESA or SOCIO (a network, RED, is billed by hand). */
export function billingPlanForKind(kind: OrgKind): BillingPlan | null {
  return kind === 'EMPRESA' ? 'EMPRESA' : kind === 'SOCIO' ? 'SOCIO' : null
}

/**
 * The first charge: the end of what is still running (trial / courtesy, or a
 * paid period), else now (null: Mercado Pago charges right away).
 */
export function subscriptionStartDate(sub: OrgSubscriptionFacts | null, now: Date): Date | null {
  if (!sub) return null
  const until =
    sub.status === 'TRIALING' ? sub.trialEndsAt : sub.status === 'ACTIVE' ? sub.currentPeriodEnd : null
  return until && until.getTime() > now.getTime() ? until : null
}

/** "<companyId>:<billingSubscriptionId>" — how a preapproval points back to Cribal. */
export function externalReference(companyId: string, billingSubscriptionId: string): string {
  return `${companyId}:${billingSubscriptionId}`
}

export function parseExternalReference(value: string | null | undefined): { companyId: string; billingSubscriptionId: string } | null {
  const m = /^([0-9a-f-]{36}):([0-9a-f-]{36})$/i.exec((value ?? '').trim())
  return m ? { companyId: m[1], billingSubscriptionId: m[2] } : null
}

export const FREQUENCY_MONTHS: Readonly<Record<BillingCycle, number>> = { MONTHLY: 1, ANNUAL: 12 }

/** The preapproval body: no plan, pending, monthly or every 12 months, in the billing currency. */
export function preapprovalInput(input: {
  quote: PriceQuote
  /** What Mercado Pago charges (PAG1.2: UYU at the BCU rate). */
  charge: ChargeAmount
  payerEmail: string
  reference: string
  startDate: Date | null
  backUrl: string
}): MpPreapprovalInput {
  return {
    reason: `Cribal · Plan ${PLAN_LABEL[input.quote.plan]} ${PERIOD_LABEL[input.quote.period].toLowerCase()}`,
    payer_email: input.payerEmail,
    back_url: input.backUrl,
    external_reference: input.reference,
    status: 'pending',
    auto_recurring: {
      frequency: FREQUENCY_MONTHS[input.quote.period],
      frequency_type: 'months',
      transaction_amount: input.charge.amount,
      currency_id: input.charge.currency,
      ...(input.startDate ? { start_date: input.startDate.toISOString() } : {}),
    },
  }
}

/** A billing subscription row, as far as "is one already running?" goes. */
export interface BillingSubscriptionFacts {
  id: string
  status: string
  cancelAtPeriodEnd: boolean
  createdAt: Date
}

/** A pending checkout older than this is considered abandoned. */
export const PENDING_TTL_MS = 24 * 60 * 60 * 1000

/** Authorized and not set to end: the subscription that charges the card. */
export function isLive(sub: Pick<BillingSubscriptionFacts, 'status' | 'cancelAtPeriodEnd'>): boolean {
  return sub.status === 'authorized' && !sub.cancelAtPeriodEnd
}

/** Waiting for the payer on Mercado Pago's page (recent enough to still count). */
export function isOpenPending(sub: Pick<BillingSubscriptionFacts, 'status' | 'createdAt'>, now: Date): boolean {
  return sub.status === 'pending' && now.getTime() - sub.createdAt.getTime() < PENDING_TTL_MS
}

export type SubscribeBlock = { kind: 'live'; id: string } | { kind: 'pending'; id: string } | null

/** Another subscription in the way of a new one: a live one, or a checkout in progress. */
export function subscribeBlock(subs: readonly BillingSubscriptionFacts[], now: Date): SubscribeBlock {
  const live = subs.find(isLive)
  if (live) return { kind: 'live', id: live.id }
  const pending = subs.find((s) => isOpenPending(s, now))
  return pending ? { kind: 'pending', id: pending.id } : null
}
