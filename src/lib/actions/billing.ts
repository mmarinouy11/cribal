'use server'

import { revalidatePath } from 'next/cache'
import { syncPendingForOrganization } from '@/lib/billing/sync'
import type { BillingCycle } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { getActiveCompany, getRequestContext } from '@/lib/authz/request-context'
import { ActionError, NotFoundError, runAction, type ActionResult } from '@/lib/authz/action-result'
import { authorizeBillingManager, billingCompanyId } from '@/lib/billing/access'
import { organizationBillingSubscriptions, organizationCompanyIds } from '@/lib/billing/queries'
import {
  BILLING_DISABLED_MESSAGE,
  cancelLiveSubscription,
  changeSubscription,
  defaultBillingDeps,
  discardPendingSubscription,
  startSubscription,
} from '@/lib/billing/service'
import { notifyCancelled } from '@/lib/billing/notify'
import { isBillingEnabled } from '@/lib/billing/config'

// "Plan y facturación" actions (PAG1). Every one: BILLING_ENABLED, a session,
// OWNER/ADMIN of that organization, never in the admin "ver como" view. They
// work on a read-only plan too (an expired account must be able to pay).

const PERIODS: readonly BillingCycle[] = ['MONTHLY', 'ANNUAL']

async function authorize(organizationId: string): Promise<{ userId: string; activeCompanyId: string | null }> {
  if (!isBillingEnabled()) throw new ActionError('INVALID', BILLING_DISABLED_MESSAGE)
  const ctx = await getRequestContext()
  const active = await getActiveCompany(ctx)
  authorizeBillingManager(ctx, organizationId, active?.mode === 'ADMIN_VIEW')
  return { userId: ctx.userId, activeCompanyId: active?.companyId ?? null }
}

function parsePeriod(value: string): BillingCycle {
  const period = PERIODS.find((p) => p === value)
  if (!period) throw new ActionError('INVALID', 'Elegí mensual o anual.')
  return period
}

/** "Suscribirme": creates the subscription on Mercado Pago; the client goes to the returned link. */
export async function subscribeToPlan(
  organizationId: string,
  period: string
): Promise<ActionResult<{ checkoutUrl: string }>> {
  return runAction(async () => {
    const { userId, activeCompanyId } = await authorize(organizationId)
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } })
    if (!user) throw new NotFoundError()
    const companyId = billingCompanyId(activeCompanyId, await organizationCompanyIds(organizationId))
    if (!companyId) throw new NotFoundError('Tu organización todavía no tiene empresas.')
    const result = await startSubscription(defaultBillingDeps(), {
      organizationId,
      companyId,
      period: parsePeriod(period),
      payerEmail: user.email,
    })
    revalidatePath('/plan')
    return { checkoutUrl: result.checkoutUrl }
  })
}

/** Drop an unfinished checkout so a new one can start. */
export async function discardPendingCheckout(organizationId: string, billingSubscriptionId: string): Promise<ActionResult> {
  return runAction(async () => {
    await authorize(organizationId)
    await discardPendingSubscription(defaultBillingDeps(), organizationId, billingSubscriptionId)
    revalidatePath('/plan')
  })
}

export interface BillingStatusView {
  /** The organization's access state. */
  orgStatus: string | null
  /** The newest card subscription's Mercado Pago status. */
  latestStatus: string | null
}

/** Polled after the return from Mercado Pago (the webhook is the source of truth). */
export async function billingStatus(organizationId: string): Promise<ActionResult<BillingStatusView>> {
  return runAction(async () => {
    await authorize(organizationId)
    // Back from Mercado Pago (the return poller asks every few seconds): the
    // pending checkout is re-read from the API, throttled, in case no webhook comes.
    await syncPendingForOrganization(organizationId)
    const [org, subs] = await Promise.all([
      prisma.subscription.findUnique({ where: { organizationId }, select: { status: true } }),
      organizationBillingSubscriptions(organizationId),
    ])
    return { orgStatus: org?.status ?? null, latestStatus: subs[0]?.status ?? null }
  })
}

/** "Cancelar suscripción": no more charges; access until the period end (returned, ISO). */
export async function cancelSubscription(organizationId: string): Promise<ActionResult<{ accessUntil: string | null }>> {
  return runAction(async () => {
    await authorize(organizationId)
    const { accessUntil } = await cancelLiveSubscription(defaultBillingDeps(), organizationId, (sub) =>
      notifyCancelled(sub.id, sub.accessUntil)
    )
    revalidatePath('/plan')
    return { accessUntil: accessUntil?.toISOString() ?? null }
  })
}

/** "Cambiar de plan": a new subscription from the end of the paid period; the client goes to Mercado Pago. */
export async function changePlan(organizationId: string, period: string): Promise<ActionResult<{ checkoutUrl: string }>> {
  return runAction(async () => {
    const { userId, activeCompanyId } = await authorize(organizationId)
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } })
    if (!user) throw new NotFoundError()
    const companyId = billingCompanyId(activeCompanyId, await organizationCompanyIds(organizationId))
    if (!companyId) throw new NotFoundError('Tu organización todavía no tiene empresas.')
    const result = await changeSubscription(defaultBillingDeps(), {
      organizationId,
      companyId,
      period: parsePeriod(period),
      payerEmail: user.email,
    })
    revalidatePath('/plan')
    return { checkoutUrl: result.checkoutUrl }
  })
}
