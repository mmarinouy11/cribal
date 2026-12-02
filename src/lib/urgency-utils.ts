import { montevideoToday, wallCivilDay, addCivilDays, isCivilWeekend } from '@/lib/dates'

export type UrgencyLevel = 'critical' | 'urgent' | 'soon' | 'normal'

/**
 * Count business days (Mon–Fri) from tomorrow through the closing date, inclusive,
 * in Montevideo calendar days (never the runtime's local/UTC day). Closing today or
 * in the past returns 0. Client-safe (no DB).
 */
export function getBusinessDaysUntilClosing(closingDate: Date, now: Date = new Date()): number {
  const today = montevideoToday(now)
  const target = wallCivilDay(closingDate)
  if (target.getTime() <= today.getTime()) return 0

  let count = 0
  let cursor = today
  while (cursor.getTime() < target.getTime()) {
    cursor = addCivilDays(cursor, 1)
    if (!isCivilWeekend(cursor)) count += 1
  }
  return count
}

export function getUrgencyLevel(businessDays: number): UrgencyLevel {
  if (businessDays <= 1) return 'critical'
  if (businessDays <= 3) return 'urgent'
  if (businessDays <= 5) return 'soon'
  return 'normal'
}
