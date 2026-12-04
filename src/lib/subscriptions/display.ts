import { trialDaysLeft } from './rules'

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
