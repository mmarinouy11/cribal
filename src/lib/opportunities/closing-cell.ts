import { isClosingInPast } from '@/lib/dates'
import {
  getBusinessDaysUntilClosing,
  isClosingToday,
  urgencyLevel,
  URGENCY_META,
  type UrgencyKey,
} from '@/lib/urgency-utils'

// How the "Cierra" column renders a closing date. Pure and network-free; the
// caller turns the 'closed' kind into <ClosedBadge>. Closing dates are stored as
// Montevideo wall time (UTC fields = the wall numbers), so formatting reads the
// UTC fields and the past/future decision uses isClosingInPast (real instant +3h).

const WEEKDAYS_ES = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']

function pad2(value: number): string {
  return value.toString().padStart(2, '0')
}

/** "Vie 04/12 12:00" from a stored closing (Montevideo wall time). */
export function formatClosingShort(closing: Date): string {
  const weekday = WEEKDAYS_ES[closing.getUTCDay()]
  return `${weekday} ${pad2(closing.getUTCDate())}/${pad2(closing.getUTCMonth() + 1)} ${pad2(
    closing.getUTCHours()
  )}:${pad2(closing.getUTCMinutes())}`
}

/** "Cerró 04/12" from a stored closing. */
export function formatClosedShort(closing: Date): string {
  return `Cerró ${pad2(closing.getUTCDate())}/${pad2(closing.getUTCMonth() + 1)}`
}

export type ClosingCell =
  | { kind: 'none' }
  | { kind: 'closed'; label: string }
  | { kind: 'future'; primary: string; secondary: string; tone: UrgencyKey }

function businessDaysPhrase(closingDate: Date, days: number, now: Date): string {
  if (isClosingToday(closingDate, now)) return 'hoy'
  if (days <= 0) return 'pronto' // 0 business days but not today (weekend/holiday)
  if (days === 1) return 'mañana'
  return `en ${days} días hábiles`
}

/**
 * The "Cierra" cell for a closing date: "Sin fecha" (null), a muted "Cerró DD/MM"
 * once the closing instant has passed (for every state — the "Cerrada" badge lives
 * in the Estado column), or a future line "Vie 04/12 12:00" with a muted "en N días
 * hábiles" and an urgency tone. A terminal opportunity (isTerminalOpportunity)
 * with a future closing shows only the date: no countdown (empty secondary) and
 * no urgency.
 */
export function closingCellLabel(
  closingDate: Date | null,
  now: Date = new Date(),
  opts: { terminal?: boolean } = {}
): ClosingCell {
  if (closingDate === null) return { kind: 'none' }
  if (isClosingInPast(closingDate, now)) {
    return { kind: 'closed', label: formatClosedShort(closingDate) }
  }
  if (opts.terminal) {
    return { kind: 'future', primary: formatClosingShort(closingDate), secondary: '', tone: 'NORMAL' }
  }
  const businessDays = getBusinessDaysUntilClosing(closingDate, now)
  return {
    kind: 'future',
    primary: formatClosingShort(closingDate),
    secondary: businessDaysPhrase(closingDate, businessDays, now),
    // Not past (checked above), so urgencyLevel is non-null.
    tone: urgencyLevel(closingDate, now) ?? 'NORMAL',
  }
}

/** Text colour per urgency tone for the muted "en N días" line (shared scale). */
export const CLOSING_TONE_CLASS: Record<UrgencyKey, string> = {
  CRITICO: URGENCY_META.CRITICO.textClass,
  URGENTE: URGENCY_META.URGENTE.textClass,
  NORMAL: URGENCY_META.NORMAL.textClass,
}
