import type { OrgKind, PlanCode, SubscriptionStatus } from '@prisma/client'
import { formatUsd, getPlan } from '../content/landing/pricing'
import { getAccessLevel, planForKind } from './subscriptions/rules'

// Plan limits, in one place. Since M5 they come from the organization's
// Subscription (plan + status), not from its kind:
//   EMPRESA:   1 company (a second one means upgrading to SOCIO).
//   SOCIO:     5 while TRIALING; ACTIVE includes 5 and allows more, each extra
//              one billed (manually, until payments exist).
//   SOCIO_RED: no limit.
//   Read-only (trial over, EXPIRED, CANCELED): none.

/** Companies included per plan; null = unlimited. */
export const INCLUDED_COMPANIES: Readonly<Record<PlanCode, number | null>> = {
  EMPRESA: 1,
  SOCIO: 5,
  SOCIO_RED: null,
}

/** The subscription facts the limits depend on. */
export interface PlanState {
  plan: PlanCode
  status: SubscriptionStatus
  trialEndsAt: Date | null
}

/**
 * The organization's plan state; a missing subscription (legacy data, never
 * after migration 33) falls back to its kind, on an open trial.
 */
export function planStateFor(sub: PlanState | null, kind: OrgKind): PlanState {
  return sub ?? { plan: planForKind(kind), status: 'TRIALING', trialEndsAt: null }
}

export { READ_ONLY_MESSAGE } from './authz/errors'
import { READ_ONLY_MESSAGE } from './authz/errors'
export const EMPRESA_LIMIT_MESSAGE = 'Para gestionar más de una empresa pasás al plan Socio.'
/** Shown when a SOCIO organization reaches its trial limit. */
export const COMPANY_LIMIT_MESSAGE = 'Con la prueba podés tener hasta 5 clientes. Escribinos para sumar más.'

/** Notice for an ACTIVE Socio adding a client beyond the included ones. */
export function extraClientNotice(): string {
  const socio = getPlan('socio')
  return `Cada cliente extra cuesta USD ${formatUsd(socio.extraClientMonthlyUsd ?? 15)} + IVA/mes.`
}

export type AddCompanyDecision =
  | { allowed: true; notice: string | null }
  | { allowed: false; reason: 'READ_ONLY' | 'UPGRADE' | 'LIMIT'; message: string }

/** Whether an organization with `currentCount` companies may add one more. */
export function addCompanyDecision(state: PlanState, currentCount: number, now: Date): AddCompanyDecision {
  if (getAccessLevel(state, now) === 'READ_ONLY') {
    return { allowed: false, reason: 'READ_ONLY', message: READ_ONLY_MESSAGE }
  }
  const included = INCLUDED_COMPANIES[state.plan]
  if (included === null || currentCount < included) return { allowed: true, notice: null }
  if (state.plan === 'EMPRESA') return { allowed: false, reason: 'UPGRADE', message: EMPRESA_LIMIT_MESSAGE }
  if (state.plan === 'SOCIO' && state.status === 'ACTIVE') return { allowed: true, notice: extraClientNotice() }
  return { allowed: false, reason: 'LIMIT', message: COMPANY_LIMIT_MESSAGE }
}

export function canAddCompany(state: PlanState, currentCount: number, now: Date): boolean {
  return addCompanyDecision(state, currentCount, now).allowed
}

/** Plan label shown in "Mi organización" / admin. */
export const PLAN_LABELS: Readonly<Record<PlanCode, string>> = {
  EMPRESA: 'Empresa',
  SOCIO: 'Socio',
  SOCIO_RED: 'Socio Red',
}

export const STATUS_LABELS: Readonly<Record<SubscriptionStatus, string>> = {
  TRIALING: 'prueba',
  ACTIVE: 'activo',
  EXPIRED: 'prueba terminada',
  CANCELED: 'cancelado',
}

/** "Socio · prueba", "Empresa · activo", "Socio · cortesía"… */
export function planStatusLabel(state: PlanState & { courtesy?: boolean }): string {
  const status = state.status === 'TRIALING' && state.courtesy ? 'cortesía' : STATUS_LABELS[state.status]
  return `${PLAN_LABELS[state.plan]} · ${status}`
}

/**
 * The upgrade offer shown to an EMPRESA owner adding a second company, built
 * from the Socio plan (pricing.ts) so it never drifts from the landing.
 */
export function upgradeOfferText(): string {
  const socio = getPlan('socio')
  return `Para gestionar más de una empresa pasás al plan Socio: USD ${formatUsd(socio.monthlyUsd)} + IVA/mes con ${socio.includedClients ?? 5} clientes, ${socio.trialDays ?? 30} días de prueba gratis.`
}
