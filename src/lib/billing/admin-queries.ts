// PAG1: platform-admin billing reads (cross-tenant by design, staff only).

import { prisma } from '@/lib/db/prisma'
import { runUnscoped } from '@/lib/db/unscoped'
import type { PendingInvoiceRow } from './invoice'

/** Approved charges whose e-factura was not issued yet, oldest first. */
export async function pendingInvoices(): Promise<PendingInvoiceRow[]> {
  const rows = await runUnscoped('platform admin: pending invoices across companies', () =>
    prisma.billingPayment.findMany({
      where: { status: 'approved', invoiceStatus: 'PENDING' },
      orderBy: [{ paidAt: 'asc' }, { createdAt: 'asc' }],
      select: {
        id: true,
        amount: true,
        currency: true,
        paidAt: true,
        amountUsd: true,
        fxRate: true,
        fxDate: true,
        company: { select: { companyName: true, profile: { select: { legalName: true, rut: true } } } },
      },
      take: 500,
    })
  )
  return rows.map((r) => ({
    paymentId: r.id,
    companyName: r.company.companyName,
    legalName: r.company.profile?.legalName ?? null,
    rut: r.company.profile?.rut ?? null,
    amount: Number(r.amount),
    currency: r.currency,
    paidAt: r.paidAt,
    amountUsd: r.amountUsd === null ? null : Number(r.amountUsd),
    fxRate: r.fxRate === null ? null : Number(r.fxRate),
    fxDate: r.fxDate,
  }))
}

export interface OrgBillingSummary {
  /** The newest non-pending subscription (else the newest). */
  status: string
  plan: string
  period: string
  amount: number
  currency: string
  cancelAtPeriodEnd: boolean
  nextChargeAt: Date | null
  providerSubscriptionId: string | null
  /** Mercado Pago's page of the preapproval (its init_point). */
  link: string | null
  lastPayment: { status: string; amount: number; currency: string; at: Date } | null
}

/** Per organization: its card subscription and last charge (staff only). */
export async function billingByOrganization(): Promise<Map<string, OrgBillingSummary>> {
  const subs = await runUnscoped('platform admin: card subscriptions of every organization', () =>
    prisma.billingSubscription.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        organizationId: true,
        status: true,
        plan: true,
        period: true,
        amount: true,
        currency: true,
        cancelAtPeriodEnd: true,
        nextChargeAt: true,
        providerSubscriptionId: true,
        initPoint: true,
        payments: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { status: true, amount: true, currency: true, paidAt: true, updatedAt: true },
        },
      },
    })
  )
  const byOrg = new Map<string, typeof subs>()
  for (const s of subs) byOrg.set(s.organizationId, [...(byOrg.get(s.organizationId) ?? []), s])
  const map = new Map<string, OrgBillingSummary>()
  for (const [organizationId, list] of byOrg) {
    // Newest first: the newest real subscription (a pending checkout only when there is nothing else).
    const current = list.find((s) => s.status !== 'pending') ?? list[0]
    const last = list
      .flatMap((s) => s.payments)
      .map((p) => ({ status: p.status, amount: Number(p.amount), currency: p.currency, at: p.paidAt ?? p.updatedAt }))
      .sort((a, b) => b.at.getTime() - a.at.getTime())[0]
    map.set(organizationId, {
      status: current.status,
      plan: current.plan,
      period: current.period,
      amount: Number(current.amount),
      currency: current.currency,
      cancelAtPeriodEnd: current.cancelAtPeriodEnd,
      nextChargeAt: current.nextChargeAt,
      providerSubscriptionId: current.providerSubscriptionId,
      link: current.initPoint,
      lastPayment: last ?? null,
    })
  }
  return map
}
