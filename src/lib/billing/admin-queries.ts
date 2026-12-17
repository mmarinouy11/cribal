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
  }))
}
