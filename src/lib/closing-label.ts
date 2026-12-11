import { addCivilDays, formatClosingDayMonth, formatClosingTime, isClosingInPast, montevideoToday, wallCivilDay } from '@/lib/dates'
import { getBusinessDaysUntilClosing, urgencyLevel, URGENCY_META, type UrgencyKey } from '@/lib/urgency-utils'

// THE closing label of the app and of every e-mail (subjects, bodies, lists,
// ficha). Montevideo calendar and business days (Mon–Fri; the project's
// business-day count has no holiday calendar). Never "0 días" nor "1 día":
//  - closed                    → "Cerró el dd/mm"
//  - today, still open         → "Cierra hoy · HH:mm"
//  - tomorrow (calendar)       → "Cierra mañana · HH:mm"
//  - ≥ 2 business days away    → "Cierra en N días hábiles"
//  - otherwise (a weekend closing 2–3 calendar days away) → "Cierra el sáb dd/mm · HH:mm"
// Closing dates are stored as Montevideo wall time (UTC fields = wall numbers).

const WEEKDAYS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']

export function closingLabel(closingAt: Date, now: Date = new Date()): string {
  if (isClosingInPast(closingAt, now)) return `Cerró el ${formatClosingDayMonth(closingAt)}`
  const time = formatClosingTime(closingAt)
  const day = wallCivilDay(closingAt).getTime()
  const today = montevideoToday(now)
  if (day === today.getTime()) return `Cierra hoy · ${time}`
  if (day === addCivilDays(today, 1).getTime()) return `Cierra mañana · ${time}`
  const businessDays = getBusinessDaysUntilClosing(closingAt, now)
  if (businessDays >= 2) return `Cierra en ${businessDays} días hábiles`
  return `Cierra el ${WEEKDAYS[closingAt.getUTCDay()]} ${formatClosingDayMonth(closingAt)} · ${time}`
}

/** The project's urgency scale for a closing (null once closed): Crítico ≤ 1 business day, Urgente 2–3, Normal > 3. */
export function closingTone(closingAt: Date, now: Date = new Date()): UrgencyKey | null {
  return urgencyLevel(closingAt, now)
}

/** Colour of a closing label (e-mails: inline hex; the app uses URGENCY_META[tone].textClass). Closed → muted gray. */
export function closingColor(closingAt: Date, now: Date = new Date()): string {
  const tone = closingTone(closingAt, now)
  return tone ? CLOSING_TONE_COLOR[tone] : '#64748b'
}

/** Crítico red, Urgente orange, Normal blue. */
export const CLOSING_TONE_COLOR: Record<UrgencyKey, string> = {
  CRITICO: URGENCY_META.CRITICO.color,
  URGENTE: URGENCY_META.URGENTE.color,
  NORMAL: URGENCY_META.NORMAL.color,
}
