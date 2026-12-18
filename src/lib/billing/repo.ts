// PAG1: the storage the webhook processor and the daily job need, behind an
// interface (an in-memory one backs the tests). The Prisma implementation reads
// billing rows through company ids (tenant guard) or unique keys.

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { runUnscoped } from '@/lib/db/unscoped'
import type { BillingSubRecord, OrgPatch, OrgSubRecord, PaymentRecord, SubPatch } from './transitions'

export interface StoredEvent {
  id: string
  type: string
  payload: unknown
  processedAt: Date | null
}

export interface BillingRepo {
  /** Insert a notification once; a repeated providerEventId is a duplicate. */
  recordEvent(event: { providerEventId: string; type: string; payload: unknown }): Promise<{ id: string; duplicate: boolean }>
  getEvent(id: string): Promise<StoredEvent | null>
  markEvent(id: string, result: { processedAt: Date | null; error: string | null }): Promise<void>
  /** Unprocessed events received since `since`, oldest first. */
  pendingEventIds(since: Date): Promise<string[]>

  findSubscription(id: string): Promise<BillingSubRecord | null>
  findSubscriptionByProviderId(providerSubscriptionId: string): Promise<BillingSubRecord | null>
  updateSubscription(id: string, patch: SubPatch): Promise<void>
  /** The preapproval id of a subscription. */
  providerId(id: string): Promise<string | null>
  /** A newer subscription replaces this one (plan change). */
  isReplaced(id: string): Promise<boolean>
  organizationSubscriptions(organizationId: string): Promise<BillingSubRecord[]>
  /** Organizations with at least one card subscription that is not pending. */
  billedOrganizationIds(): Promise<string[]>
  /** PAG1.5: subscriptions to re-read from Mercado Pago (pending or authorized, with a preapproval). */
  syncableSubscriptionIds(): Promise<string[]>

  paymentStatus(providerPaymentId: string): Promise<string | null>
  /** Insert or update by providerPaymentId; returns the row id. */
  savePayment(sub: BillingSubRecord, payment: PaymentRecord): Promise<{ id: string }>

  organization(organizationId: string): Promise<OrgSubRecord | null>
  updateOrganization(organizationId: string, patch: OrgPatch): Promise<void>
}

const subSelect = {
  id: true,
  companyId: true,
  organizationId: true,
  plan: true,
  period: true,
  status: true,
  amount: true,
  currency: true,
  payerEmail: true,
  initPoint: true,
  startDate: true,
  nextChargeAt: true,
  currentPeriodEnd: true,
  cancelAtPeriodEnd: true,
  canceledAt: true,
  endedAt: true,
  replacesId: true,
  createdAt: true,
  amountUsd: true,
  lastFxRate: true,
  lastFxDate: true,
} as const

type SubRow = Prisma.BillingSubscriptionGetPayload<{ select: typeof subSelect }>

function toRecord(row: SubRow): BillingSubRecord {
  return {
    ...row,
    amount: Number(row.amount),
    amountUsd: row.amountUsd === null ? null : Number(row.amountUsd),
    lastFxRate: row.lastFxRate === null ? null : Number(row.lastFxRate),
  }
}

const orgSelect = {
  organizationId: true,
  plan: true,
  status: true,
  trialEndsAt: true,
  billingCycle: true,
  currentPeriodEnd: true,
  activatedAt: true,
  canceledAt: true,
  courtesy: true,
  activationSource: true,
} as const

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002'
}

export const prismaBillingRepo: BillingRepo = {
  async recordEvent(event) {
    try {
      const row = await prisma.billingWebhookEvent.create({
        data: { providerEventId: event.providerEventId, type: event.type, payload: event.payload as Prisma.InputJsonValue },
        select: { id: true },
      })
      return { id: row.id, duplicate: false }
    } catch (error) {
      if (!isUniqueViolation(error)) throw error
      const row = await prisma.billingWebhookEvent.findUnique({
        where: { providerEventId: event.providerEventId },
        select: { id: true },
      })
      return { id: row?.id ?? '', duplicate: true }
    }
  },
  async getEvent(id) {
    return prisma.billingWebhookEvent.findUnique({
      where: { id },
      select: { id: true, type: true, payload: true, processedAt: true },
    })
  },
  async markEvent(id, result) {
    await prisma.billingWebhookEvent.update({ where: { id }, data: result })
  },
  async pendingEventIds(since) {
    const rows = await prisma.billingWebhookEvent.findMany({
      where: { processedAt: null, receivedAt: { gte: since } },
      orderBy: { receivedAt: 'asc' },
      select: { id: true },
      take: 500,
    })
    return rows.map((r) => r.id)
  },

  async findSubscription(id) {
    const row = await prisma.billingSubscription.findUnique({ where: { id }, select: subSelect })
    return row ? toRecord(row) : null
  },
  async findSubscriptionByProviderId(providerSubscriptionId) {
    const row = await prisma.billingSubscription.findUnique({ where: { providerSubscriptionId }, select: subSelect })
    return row ? toRecord(row) : null
  },
  async updateSubscription(id, patch) {
    if (Object.keys(patch).length === 0) return
    await prisma.billingSubscription.update({ where: { id }, data: patch })
  },
  async providerId(id) {
    const row = await prisma.billingSubscription.findUnique({ where: { id }, select: { providerSubscriptionId: true } })
    return row?.providerSubscriptionId ?? null
  },
  async isReplaced(id) {
    const sub = await prisma.billingSubscription.findUnique({ where: { id }, select: { companyId: true, organizationId: true } })
    if (!sub) return false
    const companies = await prisma.companyConfig.findMany({ where: { organizationId: sub.organizationId }, select: { id: true } })
    const count = await prisma.billingSubscription.count({
      where: { companyId: { in: companies.map((c) => c.id).concat(sub.companyId) }, replacesId: id },
    })
    return count > 0
  },
  async organizationSubscriptions(organizationId) {
    const companies = await prisma.companyConfig.findMany({ where: { organizationId }, select: { id: true } })
    if (companies.length === 0) return []
    const rows = await prisma.billingSubscription.findMany({
      where: { companyId: { in: companies.map((c) => c.id) }, organizationId },
      orderBy: { createdAt: 'desc' },
      select: subSelect,
    })
    return rows.map(toRecord)
  },
  async billedOrganizationIds() {
    // Cross-tenant by design (the daily job): ids only.
    const rows = await runUnscoped('billing job: organizations with card subscriptions', () =>
      prisma.billingSubscription.findMany({
        where: { status: { not: 'pending' } },
        distinct: ['organizationId'],
        select: { organizationId: true },
      })
    )
    return rows.map((r) => r.organizationId)
  },

  async syncableSubscriptionIds() {
    // Cross-tenant by design (the daily job): ids only.
    const rows = await runUnscoped('billing job: subscriptions to sync with Mercado Pago', () =>
      prisma.billingSubscription.findMany({
        where: { status: { in: ['pending', 'authorized'] }, providerSubscriptionId: { not: null } },
        orderBy: { createdAt: 'asc' },
        select: { id: true },
      })
    )
    return rows.map((r) => r.id)
  },

  async paymentStatus(providerPaymentId) {
    const row = await prisma.billingPayment.findUnique({ where: { providerPaymentId }, select: { status: true } })
    return row?.status ?? null
  },
  async savePayment(sub, payment) {
    const data = {
      amount: payment.amount,
      currency: payment.currency,
      status: payment.status,
      paidAt: payment.paidAt,
      failureReason: payment.failureReason,
      ...(payment.status === 'approved'
        ? { amountUsd: payment.amountUsd ?? null, fxRate: payment.fxRate ?? null, fxDate: payment.fxDate ?? null }
        : {}),
    }
    const row = await prisma.billingPayment.upsert({
      where: { providerPaymentId: payment.providerPaymentId },
      create: { ...data, providerPaymentId: payment.providerPaymentId, companyId: sub.companyId, subscriptionId: sub.id },
      update: data,
      select: { id: true },
    })
    return row
  },

  async organization(organizationId) {
    return prisma.subscription.findUnique({ where: { organizationId }, select: orgSelect })
  },
  async updateOrganization(organizationId, patch) {
    if (Object.keys(patch).length === 0) return
    await prisma.subscription.update({ where: { organizationId }, data: patch })
  },
}
