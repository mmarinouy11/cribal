// PAG1: billing reads for an organization. Billing rows are company-scoped
// (tenant guard): an organization's rows are read through its own company ids,
// never through a bare organizationId filter.

import { prisma } from '@/lib/db/prisma'
import { isLive, isOpenPending } from './start'

/** The ids of an organization's companies (the tenant filter of its billing rows). */
export async function organizationCompanyIds(organizationId: string): Promise<string[]> {
  const rows = await prisma.companyConfig.findMany({ where: { organizationId }, select: { id: true } })
  return rows.map((r) => r.id)
}

/** The organization's billing subscriptions, newest first. */
export async function organizationBillingSubscriptions(organizationId: string) {
  const companyIds = await organizationCompanyIds(organizationId)
  if (companyIds.length === 0) return []
  return prisma.billingSubscription.findMany({
    where: { companyId: { in: companyIds }, organizationId },
    orderBy: { createdAt: 'desc' },
  })
}

/** The organization's last charges, newest first. */
export async function organizationBillingPayments(organizationId: string, take = 12) {
  const companyIds = await organizationCompanyIds(organizationId)
  if (companyIds.length === 0) return []
  return prisma.billingPayment.findMany({
    where: { companyId: { in: companyIds }, subscription: { organizationId } },
    orderBy: { createdAt: 'desc' },
    take,
  })
}

/** A live card subscription or a checkout in progress. */
export async function hasOpenBillingSubscription(organizationId: string, now: Date = new Date()): Promise<boolean> {
  const subs = await organizationBillingSubscriptions(organizationId)
  return subs.some((s) => isLive(s) || isOpenPending(s, now))
}

/** A card subscription that charges the card (authorized, not set to end). */
export async function hasLiveBillingSubscription(organizationId: string): Promise<boolean> {
  return (await organizationBillingSubscriptions(organizationId)).some(isLive)
}
