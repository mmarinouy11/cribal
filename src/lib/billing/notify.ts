// PAG1: what a billing state change tells people. The client: the
// organization's OWNERs and the payer (approved, rejected, cancelled); the
// team: an admin alert for a rejected charge. One e-mail per notice (send log),
// so two notifications of the same change never mail twice.

import { prisma } from '@/lib/db/prisma'
import { dbSendLog, montevideoDay, sendOnce } from '@/lib/email/send-log'
import { sendTrialEmail, type TrialEmail } from '@/lib/email/subscription'
import { buildPaymentApproved, buildPaymentRejected, buildSubscriptionCancelled, rejectionReason } from '@/lib/email/billing'
import { sendAdminMailOnce } from '@/lib/email/admin-alert'
import { formatMoney } from './catalog'
import type { BillingNotice, BillingSubRecord } from './transitions'

const TAG = '[CRIBAL][BILLING]'

async function recipients(organizationId: string, payerEmail: string): Promise<{ name: string; to: string[] }> {
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { name: true, memberships: { where: { role: 'OWNER' }, select: { user: { select: { email: true } } } } },
  })
  const emails = [...(org?.memberships.map((m) => m.user.email) ?? []), payerEmail]
  const to = [...new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean))]
  return { name: org?.name ?? 'tu organización', to }
}

async function send(to: string[], kind: string, email: TrialEmail): Promise<void> {
  if (to.length === 0) return
  const result = await sendOnce(dbSendLog, { recipient: to[0], kind, day: montevideoDay() }, () => sendTrialEmail(to, email))
  console.log(`${TAG} mail ${kind} ${result === 'sent' ? 'enviado' : 'ya enviado'} a ${to.length} destinatario(s)`)
}

export async function notifyBilling(notice: BillingNotice, sub: BillingSubRecord): Promise<void> {
  const { name, to } = await recipients(sub.organizationId, sub.payerEmail)
  switch (notice.kind) {
    case 'approved':
      await send(
        to,
        `BILLING_APPROVED:${notice.paymentProviderId}`,
        buildPaymentApproved({
          organizationName: name,
          plan: sub.plan,
          period: sub.period,
          amount: notice.amount,
          currency: notice.currency,
          paidAt: notice.paidAt,
          periodEnd: notice.periodEnd,
          amountUsd: notice.amountUsd ?? null,
          fxRate: notice.fxRate ?? null,
          fxDate: notice.fxDate ?? null,
          nextChargeAt: sub.nextChargeAt,
        })
      )
      return
    case 'rejected': {
      await send(
        to,
        `BILLING_REJECTED:${notice.paymentProviderId}`,
        buildPaymentRejected({
          organizationName: name,
          amount: notice.amount,
          currency: notice.currency,
          reason: notice.reason,
          accessUntil: notice.accessUntil,
        })
      )
      await sendAdminMailOnce(
        `billing_rejected:${notice.paymentProviderId}`,
        `Cribal · Cobro rechazado: ${name}`,
        [
          `Organización: ${name} (${sub.organizationId})`,
          `Empresa: ${sub.companyId}`,
          `Suscripción: ${sub.id} · ${sub.plan} ${sub.period}`,
          `Monto: ${formatMoney(notice.amount, notice.currency)}`,
          `Motivo: ${notice.reason} (${rejectionReason(notice.reason)})`,
          `Acceso hasta: ${notice.accessUntil?.toISOString().slice(0, 10) ?? '—'}`,
          `Pagador: ${sub.payerEmail}`,
        ]
      )
      return
    }
    case 'cancelled':
      await send(
        to,
        `BILLING_CANCELLED:${notice.subscriptionId}`,
        buildSubscriptionCancelled({ organizationName: name, accessUntil: notice.accessUntil })
      )
      return
  }
}

/** A cancellation made from Cribal (the webhook then finds it already ended: no second notice). */
export async function notifyCancelled(billingSubscriptionId: string, accessUntil: Date | null): Promise<void> {
  const sub = await prisma.billingSubscription.findUnique({
    where: { id: billingSubscriptionId },
    select: { organizationId: true, payerEmail: true },
  })
  if (!sub) return
  const { name, to } = await recipients(sub.organizationId, sub.payerEmail)
  await send(to, `BILLING_CANCELLED:${billingSubscriptionId}`, buildSubscriptionCancelled({ organizationName: name, accessUntil }))
}
