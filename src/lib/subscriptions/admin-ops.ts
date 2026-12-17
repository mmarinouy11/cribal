import type { BillingCycle, PlanCode } from '@prisma/client'
import { standardTrialEnd, trialEndPatch, type SubscriptionFacts, type SubscriptionPatch } from './rules'

// Platform-admin operations on a subscription (pure: each returns the patch to
// apply). Whenever trialEndsAt changes, trialEndPatch resets the reminders and
// the expired notice, and an EXPIRED subscription with a future end goes back
// to TRIALING.

export type SubscriptionOperation =
  | { op: 'activate'; cycle: BillingCycle }
  | { op: 'extend'; days: 7 | 14 | 30 }
  | { op: 'setTrialEnd'; date: string }
  | { op: 'standardTrial' }
  | { op: 'setCourtesy'; courtesy: boolean }
  | { op: 'changePlan'; plan: PlanCode }
  | { op: 'cancel' }
  | { op: 'reactivate' }

export interface AdminPatch extends SubscriptionPatch {
  billingCycle?: BillingCycle | null
  currentPeriodEnd?: Date | null
  activatedAt?: Date | null
  canceledAt?: Date | null
  courtesy?: boolean
  /** PAG1: "MANUAL" — the card billing job never touches what an admin set by hand. */
  activationSource?: string | null
}

const MONTEVIDEO_OFFSET_MS = 3 * 60 * 60 * 1000
const MS_PER_DAY = 24 * 60 * 60 * 1000

/** "2027-03-04" (date picker) → the end of that day in Montevideo, or null. */
export function montevideoEndOfDay(date: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!m) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const wall = Date.UTC(y, mo - 1, d, 23, 59, 59)
  const check = new Date(wall)
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null
  return new Date(wall + MONTEVIDEO_OFFSET_MS)
}

/** Same day next month / next year (clamped to the month's last day). */
export function addBillingPeriod(from: Date, cycle: BillingCycle): Date {
  const months = cycle === 'MONTHLY' ? 1 : 12
  const target = new Date(from.getTime())
  const day = target.getUTCDate()
  target.setUTCDate(1)
  target.setUTCMonth(target.getUTCMonth() + months)
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate()
  target.setUTCDate(Math.min(day, lastDay))
  return target
}

export type AdminOpResult = { ok: true; patch: AdminPatch } | { ok: false; message: string }

export function applyAdminOperation(
  sub: SubscriptionFacts,
  operation: SubscriptionOperation,
  now: Date
): AdminOpResult {
  switch (operation.op) {
    case 'activate':
      return {
        ok: true,
        patch: {
          status: 'ACTIVE',
          activatedAt: now,
          billingCycle: operation.cycle,
          currentPeriodEnd: addBillingPeriod(now, operation.cycle),
          canceledAt: null,
          activationSource: 'MANUAL',
        },
      }
    case 'extend': {
      // From the current end when it is still ahead, else from now.
      const base = sub.trialEndsAt && sub.trialEndsAt.getTime() > now.getTime() ? sub.trialEndsAt : now
      return { ok: true, patch: trialEndPatch(sub, new Date(base.getTime() + operation.days * MS_PER_DAY), now) }
    }
    case 'setTrialEnd': {
      const end = montevideoEndOfDay(operation.date)
      if (!end) return { ok: false, message: 'Fecha inválida.' }
      return { ok: true, patch: trialEndPatch(sub, end, now) }
    }
    case 'standardTrial':
      return { ok: true, patch: trialEndPatch(sub, standardTrialEnd(sub.plan, now), now) }
    case 'setCourtesy':
      return { ok: true, patch: { courtesy: operation.courtesy } }
    case 'changePlan':
      return { ok: true, patch: { plan: operation.plan } }
    case 'cancel':
      return { ok: true, patch: { status: 'CANCELED', canceledAt: now, activationSource: 'MANUAL' } }
    case 'reactivate':
      // A paying customer goes back to ACTIVE; anyone else gets a new standard trial.
      if (sub.activatedAt) return { ok: true, patch: { status: 'ACTIVE', canceledAt: null, activationSource: 'MANUAL' } }
      return {
        ok: true,
        patch: { canceledAt: null, ...trialEndPatch(sub, standardTrialEnd(sub.plan, now), now), status: 'TRIALING' },
      }
  }
}

/** Short Spanish label for the log / toast. */
export function operationLabel(operation: SubscriptionOperation): string {
  switch (operation.op) {
    case 'activate':
      return `activar (${operation.cycle === 'MONTHLY' ? 'mensual' : 'anual'})`
    case 'extend':
      return `extender prueba +${operation.days} días`
    case 'setTrialEnd':
      return `fin de prueba ${operation.date}`
    case 'standardTrial':
      return 'prueba estándar desde hoy'
    case 'setCourtesy':
      return operation.courtesy ? 'marcar cortesía' : 'quitar cortesía'
    case 'changePlan':
      return `cambiar plan a ${operation.plan}`
    case 'cancel':
      return 'cancelar'
    case 'reactivate':
      return 'reactivar'
  }
}

const PLANS: readonly PlanCode[] = ['EMPRESA', 'SOCIO', 'SOCIO_RED']
const CYCLES: readonly BillingCycle[] = ['MONTHLY', 'ANNUAL']

/** Validate an operation coming from the client (server actions get untyped input). */
export function parseOperation(raw: unknown): SubscriptionOperation | null {
  if (typeof raw !== 'object' || raw === null) return null
  const o = raw as Record<string, unknown>
  switch (o.op) {
    case 'activate':
      return CYCLES.includes(o.cycle as BillingCycle) ? { op: 'activate', cycle: o.cycle as BillingCycle } : null
    case 'extend':
      return o.days === 7 || o.days === 14 || o.days === 30 ? { op: 'extend', days: o.days } : null
    case 'setTrialEnd':
      return typeof o.date === 'string' && montevideoEndOfDay(o.date) ? { op: 'setTrialEnd', date: o.date } : null
    case 'standardTrial':
      return { op: 'standardTrial' }
    case 'setCourtesy':
      return typeof o.courtesy === 'boolean' ? { op: 'setCourtesy', courtesy: o.courtesy } : null
    case 'changePlan':
      return PLANS.includes(o.plan as PlanCode) ? { op: 'changePlan', plan: o.plan as PlanCode } : null
    case 'cancel':
      return { op: 'cancel' }
    case 'reactivate':
      return { op: 'reactivate' }
    default:
      return null
  }
}
