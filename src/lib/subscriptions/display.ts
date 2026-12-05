import { getAccessLevel, trialDaysLeft } from './rules'
import { trialTerms } from '../plans'
import type { SubscriptionStatus } from '@prisma/client'

// Display helpers for subscriptions (Spanish, Montevideo calendar).

/** "4 de marzo de 2027" in Montevideo. */
export function formatTrialDate(date: Date): string {
  return new Intl.DateTimeFormat('es-UY', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'America/Montevideo',
  }).format(date)
}

/** "quedan 12 días", "último día", "terminó" — for a trial end. */
export function daysLeftLabel(trialEndsAt: Date, now: Date): string {
  if (trialEndsAt.getTime() <= now.getTime()) return 'terminó'
  const left = trialDaysLeft(trialEndsAt, now) ?? 0
  if (left <= 0) return 'último día'
  return left === 1 ? 'queda 1 día' : `quedan ${left} días`
}

export type SubscriptionBanner =
  | { kind: 'ending'; message: string }
  | { kind: 'expired'; message: string }

/** Days before the trial end from which the dashboard shows the banner. */
export const BANNER_FROM_DAYS = 7

/**
 * Dashboard banner: from 7 days before the trial end, and once the plan is
 * read-only. Courtesy accounts get "período de cortesía" wording.
 */
export function subscriptionBanner(
  sub: { status: SubscriptionStatus; trialEndsAt: Date | null; courtesy: boolean } | null,
  now: Date
): SubscriptionBanner | null {
  if (!sub) return null
  if (getAccessLevel(sub, now) === 'READ_ONLY') {
    return {
      kind: 'expired',
      message: `${trialTerms(sub.courtesy).endedSentence}. Activá tu plan para seguir recibiendo oportunidades.`,
    }
  }
  if (sub.status !== 'TRIALING' || !sub.trialEndsAt) return null
  const left = trialDaysLeft(sub.trialEndsAt, now)
  if (left === null || left > BANNER_FROM_DAYS) return null
  const terms = trialTerms(sub.courtesy)
  const period = terms.daysOf
  if (left <= 0) {
    return { kind: 'ending', message: `Hoy termina ${terms.period}` }
  }
  return { kind: 'ending', message: left === 1 ? `Te queda 1 día ${period}` : `Te quedan ${left} días ${period}` }
}

/** "2027-03-04" (date picker value) → "04/03/2027"; anything else is returned as is. */
export function pickerDateLabel(value: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  return m ? `${m[3]}/${m[2]}/${m[1]}` : value
}

/** "2027-03-04": the Montevideo calendar date, for a date picker. */
export function montevideoDateInput(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'America/Montevideo',
  }).format(date)
}
