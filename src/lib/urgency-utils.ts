import {
  montevideoToday,
  wallCivilDay,
  addCivilDays,
  isCivilWeekend,
  isClosingInPast,
  formatClosingTime,
  formatClosingDayMonth,
} from '@/lib/dates'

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

// The single app-wide urgency scale (3 levels), shared by the ficha badge, the
// timeline dots + legend, "Atención requerida" and the lists' "Cierra" tone.
export type UrgencyKey = 'CRITICO' | 'URGENTE' | 'NORMAL'

export interface UrgencyMeta {
  /** Short label ("Crítico"). */
  label: string
  /** Hex colour for dots / inline styles. */
  color: string
  /** Tailwind text-colour class (same hex). */
  textClass: string
  /** Legend text with the business-day range. */
  legend: string
}

export const URGENCY_META: Record<UrgencyKey, UrgencyMeta> = {
  CRITICO: {
    label: 'Crítico',
    color: '#ef4444',
    textClass: 'text-[#ef4444]',
    legend: 'Crítico (≤1 día hábil)',
  },
  URGENTE: {
    label: 'Urgente',
    color: '#f59e0b',
    textClass: 'text-[#f59e0b]',
    legend: 'Urgente (2–3 días hábiles)',
  },
  NORMAL: {
    label: 'Normal',
    color: '#06b6d4',
    textClass: 'text-[#06b6d4]',
    legend: 'Normal (>3 días hábiles)',
  },
}

/** Order for the legend. */
export const URGENCY_LEGEND: UrgencyKey[] = ['CRITICO', 'URGENTE', 'NORMAL']

/**
 * Urgency of a closing date: Crítico ≤1 business day, Urgente 2–3, Normal >3.
 * Returns null when there is no closing date or it is already past (nothing urgent
 * to show). Built on the Montevideo-day business-day count.
 */
export function urgencyLevel(closingDate: Date | null, now: Date = new Date()): UrgencyKey | null {
  if (closingDate === null || isClosingInPast(closingDate, now)) return null
  const businessDays = getBusinessDaysUntilClosing(closingDate, now)
  if (businessDays <= 1) return 'CRITICO'
  if (businessDays <= 3) return 'URGENTE'
  return 'NORMAL'
}

/** Whether a closing falls on today's Montevideo calendar day. */
export function isClosingToday(closingDate: Date, now: Date = new Date()): boolean {
  return wallCivilDay(closingDate).getTime() === montevideoToday(now).getTime()
}

/**
 * The single uppercase "closing countdown" headline for emails, alerts and the
 * dashboard's "Atención requerida" card. Montevideo business days. The rule that
 * matters: a call closing TODAY reads "CIERRA HOY · HH:mm" — never
 * "CIERRA EN 0 DÍAS HÁBILES". Cases:
 *  - already closed            → "CERRADO" (defensive; these are filtered upstream)
 *  - closes today (still open) → "CIERRA HOY · HH:mm"
 *  - ≥1 business day away      → "CIERRA EN N DÍA(S) HÁBIL(ES)"
 *  - 0 business days, not today (e.g. a weekend closing) → "CIERRA EL DD/MM · HH:mm"
 */
export function closingCountdownLabel(closingDate: Date, now: Date = new Date()): string {
  if (isClosingInPast(closingDate, now)) return 'CERRADO'
  if (isClosingToday(closingDate, now)) return `CIERRA HOY · ${formatClosingTime(closingDate)}`
  const businessDays = getBusinessDaysUntilClosing(closingDate, now)
  if (businessDays >= 1) {
    return `CIERRA EN ${businessDays} DÍA${businessDays === 1 ? '' : 'S'} HÁBIL${
      businessDays === 1 ? '' : 'ES'
    }`
  }
  // 0 business days but not today: a non-business day (weekend/holiday) closing soon.
  return `CIERRA EL ${formatClosingDayMonth(closingDate)} · ${formatClosingTime(closingDate)}`
}
