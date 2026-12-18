// PAG1.3: where the organization's managers go to see or choose a plan, and
// when the tablero asks them to choose one. Pure.

import type { SubscriptionStatus } from '@prisma/client'
import { trialTerms } from '@/lib/plans'
import { trialDaysLeft } from '@/lib/subscriptions/rules'

/** The tablero notice shows from this many days before the trial / courtesy ends. */
export const CHOOSE_PLAN_FROM_DAYS = 7

/** "Ver planes": /plan with card billing on and a manager; else the public price page. */
export function plansHref(billingEnabled: boolean, canManage: boolean): string {
  return billingEnabled && canManage ? '/plan' : '/precios'
}

/**
 * The tablero's "Elegir plan" notice: card billing on, a manager, a trial or
 * courtesy ending within 7 days (today included) and no card subscription yet
 * (live or checking out). Null otherwise.
 */
export function choosePlanNotice(input: {
  billingEnabled: boolean
  canManage: boolean
  sub: { status: SubscriptionStatus; trialEndsAt: Date | null; courtesy: boolean } | null
  hasOpenBillingSubscription: boolean
  now: Date
}): { message: string; href: '/plan' } | null {
  const { sub } = input
  if (!input.billingEnabled || !input.canManage || input.hasOpenBillingSubscription) return null
  if (!sub || sub.status !== 'TRIALING' || !sub.trialEndsAt) return null
  const left = trialDaysLeft(sub.trialEndsAt, input.now)
  if (left === null || left < 0 || left > CHOOSE_PLAN_FROM_DAYS) return null
  const terms = trialTerms(sub.courtesy)
  const when = left === 0 ? `Hoy termina ${terms.period}` : left === 1 ? `Mañana termina ${terms.period}` : `En ${left} días termina ${terms.period}`
  return { message: `${when}. Elegí tu plan para seguir recibiendo oportunidades sin cortes.`, href: '/plan' }
}
