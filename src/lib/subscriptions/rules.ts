import type { OrgKind, PlanCode, SubscriptionStatus } from '@prisma/client'
import { montevideoToday } from '../dates'

// Subscription lifecycle rules (M5), pure: no Prisma client, no session. Trials
// are counted on the Montevideo calendar (dates.ts). No payments yet — the
// platform admin activates accounts by hand.

const MS_PER_DAY = 24 * 60 * 60 * 1000

/** Trial length per plan (no free plan): EMPRESA 14 days, SOCIO 30. */
export const TRIAL_DAYS: Readonly<Record<PlanCode, number>> = {
  EMPRESA: 14,
  SOCIO: 30,
  SOCIO_RED: 30,
}

/** One-time automatic extension for EMPRESA trials without results. */
export const AUTO_EXTENSION_DAYS = 7

/** Days before the trial end at which reminders are sent. */
export const REMINDER_DAYS = [7, 3, 1] as const
export type ReminderKind = 7 | 3 | 1

export interface SubscriptionFacts {
  plan: PlanCode
  status: SubscriptionStatus
  trialEndsAt: Date | null
  trialExtendedAt: Date | null
  activatedAt: Date | null
  courtesy: boolean
  reminder7SentAt: Date | null
  reminder3SentAt: Date | null
  reminder1SentAt: Date | null
  expiredNoticeSentAt: Date | null
}

export function planForKind(kind: OrgKind): PlanCode {
  return kind === 'EMPRESA' ? 'EMPRESA' : kind === 'SOCIO' ? 'SOCIO' : 'SOCIO_RED'
}

export function kindForPlan(plan: PlanCode): OrgKind {
  return plan === 'EMPRESA' ? 'EMPRESA' : plan === 'SOCIO' ? 'SOCIO' : 'RED'
}

function addDaysExact(date: Date, days: number): Date {
  return new Date(date.getTime() + days * MS_PER_DAY)
}

// ---------------------------------------------------------------------------
// Access
// ---------------------------------------------------------------------------

export type AccessLevel = 'FULL' | 'READ_ONLY'

/**
 * Full access while TRIALING with the trial end in the future (or with no end
 * date) and while ACTIVE; read-only otherwise (trial over, EXPIRED, CANCELED).
 * No subscription at all (legacy data) never locks anyone out.
 */
export function getAccessLevel(sub: Pick<SubscriptionFacts, 'status' | 'trialEndsAt'> | null, now: Date): AccessLevel {
  if (!sub) return 'FULL'
  if (sub.status === 'ACTIVE') return 'FULL'
  if (sub.status === 'TRIALING') {
    return sub.trialEndsAt === null || sub.trialEndsAt.getTime() > now.getTime() ? 'FULL' : 'READ_ONLY'
  }
  return 'READ_ONLY'
}

/**
 * Whole Montevideo calendar days from today to the trial end day (0 on the
 * last day, negative once past); null without a trial end.
 */
export function trialDaysLeft(trialEndsAt: Date | null, now: Date): number | null {
  if (!trialEndsAt) return null
  return Math.round((montevideoToday(trialEndsAt).getTime() - montevideoToday(now).getTime()) / MS_PER_DAY)
}

// ---------------------------------------------------------------------------
// Creation, upgrade
// ---------------------------------------------------------------------------

export interface NewSubscription {
  plan: PlanCode
  status: SubscriptionStatus
  trialEndsAt: Date
}

/** A new account's trial: EMPRESA 14 days, SOCIO 30 (from now). */
export function initialSubscription(plan: PlanCode, now: Date): NewSubscription {
  return { plan, status: 'TRIALING', trialEndsAt: addDaysExact(now, TRIAL_DAYS[plan]) }
}

/** "Prueba estándar desde hoy": now + 14 days (EMPRESA) or + 30 (SOCIO / SOCIO_RED). */
export function standardTrialEnd(plan: PlanCode, now: Date): Date {
  return addDaysExact(now, TRIAL_DAYS[plan])
}

export interface SubscriptionPatch {
  plan?: PlanCode
  status?: SubscriptionStatus
  trialEndsAt?: Date | null
  trialExtendedAt?: Date | null
  notes?: string | null
  reminder7SentAt?: Date | null
  reminder3SentAt?: Date | null
  reminder1SentAt?: Date | null
  expiredNoticeSentAt?: Date | null
}

function appendNote(notes: string | null, line: string): string {
  return notes ? `${notes}\n${line}` : line
}

/**
 * EMPRESA → SOCIO: plan SOCIO. While TRIALING the trial runs at least 30 days
 * from now (never shortened); an ACTIVE subscription stays ACTIVE with a note
 * for manual billing.
 */
export function upgradePatch(
  sub: Pick<SubscriptionFacts, 'status' | 'trialEndsAt'> & { notes: string | null },
  now: Date
): SubscriptionPatch {
  if (sub.status === 'TRIALING') {
    const socioEnd = addDaysExact(now, TRIAL_DAYS.SOCIO)
    const current = sub.trialEndsAt
    const trialEndsAt = current && current.getTime() > socioEnd.getTime() ? current : socioEnd
    return { plan: 'SOCIO', ...trialEndPatch(sub, trialEndsAt, now) }
  }
  if (sub.status === 'ACTIVE') {
    return {
      plan: 'SOCIO',
      notes: appendNote(
        sub.notes,
        `${now.toISOString().slice(0, 10)}: pasó de EMPRESA a SOCIO — facturar el plan Socio manualmente.`
      ),
    }
  }
  return { plan: 'SOCIO' }
}

// ---------------------------------------------------------------------------
// Trial end changes (admin: extend / edit / reactivate)
// ---------------------------------------------------------------------------

/**
 * A new trial end: reminders and the expired notice are reset so they go out
 * again for the new date, and an EXPIRED subscription whose new end is in the
 * future goes back to TRIALING.
 */
export function trialEndPatch(
  sub: Pick<SubscriptionFacts, 'status'>,
  trialEndsAt: Date,
  now: Date
): SubscriptionPatch {
  return {
    trialEndsAt,
    reminder7SentAt: null,
    reminder3SentAt: null,
    reminder1SentAt: null,
    expiredNoticeSentAt: null,
    ...(sub.status === 'EXPIRED' && trialEndsAt.getTime() > now.getTime() ? { status: 'TRIALING' as const } : {}),
  }
}

// ---------------------------------------------------------------------------
// Daily job: reminders, extension, expiry
// ---------------------------------------------------------------------------

/**
 * The reminder to send today, if any: 7, 3 or 1 days before the trial end
 * (Montevideo calendar), each once. If the job missed a day, only the most
 * urgent pending one is sent (the earlier ones are marked as sent with it).
 */
export function dueReminder(sub: SubscriptionFacts, now: Date): ReminderKind | null {
  if (sub.status !== 'TRIALING' || !sub.trialEndsAt) return null
  if (sub.trialEndsAt.getTime() <= now.getTime()) return null
  const left = trialDaysLeft(sub.trialEndsAt, now)
  if (left === null || left < 1) return null
  if (left <= 1 && !sub.reminder1SentAt) return 1
  if (left <= 3 && left > 1 && !sub.reminder3SentAt) return 3
  if (left <= 7 && left > 3 && !sub.reminder7SentAt) return 7
  return null
}

/** Fields to stamp when sending reminder `kind` (and any earlier one skipped). */
export function reminderSentPatch(kind: ReminderKind, sub: SubscriptionFacts, now: Date): SubscriptionPatch {
  return {
    reminder7SentAt: sub.reminder7SentAt ?? now,
    ...(kind <= 3 ? { reminder3SentAt: sub.reminder3SentAt ?? now } : {}),
    ...(kind === 1 ? { reminder1SentAt: sub.reminder1SentAt ?? now } : {}),
  }
}

/** The trial has ended and the job must act (extend or expire). */
export function isTrialDue(sub: Pick<SubscriptionFacts, 'status' | 'trialEndsAt'>, now: Date): boolean {
  return sub.status === 'TRIALING' && sub.trialEndsAt !== null && sub.trialEndsAt.getTime() <= now.getTime()
}

/**
 * Automatic extension: EMPRESA only, once, never for courtesy accounts, and only
 * when the organization got no new relevant opportunity during the trial.
 */
export function shouldAutoExtend(
  sub: Pick<SubscriptionFacts, 'plan' | 'courtesy' | 'trialExtendedAt'>,
  hadRelevantOpportunity: boolean
): boolean {
  return sub.plan === 'EMPRESA' && !sub.courtesy && sub.trialExtendedAt === null && !hadRelevantOpportunity
}

/** What the daily job does with a due trial. */
export function expiryPatch(sub: SubscriptionFacts, hadRelevantOpportunity: boolean, now: Date): SubscriptionPatch {
  if (shouldAutoExtend(sub, hadRelevantOpportunity)) {
    return {
      trialExtendedAt: now,
      ...trialEndPatch(sub, addDaysExact(now, AUTO_EXTENSION_DAYS), now),
    }
  }
  return { status: 'EXPIRED' }
}
