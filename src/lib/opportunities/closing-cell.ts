import { isClosingInPast } from '@/lib/dates'
import { getBusinessDaysUntilClosing, getUrgencyLevel, type UrgencyLevel } from '@/lib/urgency-utils'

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
  | { kind: 'closed' }
  | { kind: 'closed-ofertada'; label: string }
  | { kind: 'future'; primary: string; secondary: string; tone: UrgencyLevel }

function businessDaysPhrase(days: number): string {
  if (days <= 0) return 'hoy'
  if (days === 1) return 'mañana'
  return `en ${days} días hábiles`
}

/**
 * The "Cierra" cell for a closing date: "Sin fecha" (null), the <ClosedBadge> (past)
 * or "Cerró DD/MM" (past + already bid), or a future line "Vie 04/12 12:00" with a
 * muted "en N días hábiles" and an urgency tone.
 */
export function closingCellLabel(
  closingDate: Date | null,
  now: Date = new Date(),
  opts: { ofertada?: boolean } = {}
): ClosingCell {
  if (closingDate === null) return { kind: 'none' }
  if (isClosingInPast(closingDate, now)) {
    return opts.ofertada
      ? { kind: 'closed-ofertada', label: formatClosedShort(closingDate) }
      : { kind: 'closed' }
  }
  const businessDays = getBusinessDaysUntilClosing(closingDate)
  return {
    kind: 'future',
    primary: formatClosingShort(closingDate),
    secondary: businessDaysPhrase(businessDays),
    tone: getUrgencyLevel(businessDays),
  }
}

/** Text colour per urgency tone for the muted "en N días" line. */
export const CLOSING_TONE_CLASS: Record<UrgencyLevel, string> = {
  critical: 'text-[#dc2626]',
  urgent: 'text-[#d97706]',
  soon: 'text-[#ca8a04]',
  normal: 'text-[#94a3b8]',
}
