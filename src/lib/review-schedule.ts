import { nextScheduledRunAt } from './schedule'
import {
  montevideoParts,
  montevideoDayKey,
  formatMontevideoTime,
  formatMontevideoShortDateTime,
} from './time-montevideo'

// Human labels for the "Última ejecución" dashboard card, in Montevideo time.

const WEEKDAYS_ES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
const MS_PER_DAY = 24 * 60 * 60 * 1000

/**
 * Last review as an absolute Montevideo time: "hoy 12:00" today, "ayer 12:00"
 * yesterday, otherwise "DD/MM 12:00". `instant` is a true run timestamp.
 */
export function formatLastReviewLabel(instant: Date, now: Date = new Date()): string {
  const key = montevideoDayKey(instant)
  const todayKey = montevideoDayKey(now)
  const yesterdayKey = montevideoDayKey(new Date(now.getTime() - MS_PER_DAY))
  if (key === todayKey) return `hoy ${formatMontevideoTime(instant)}`
  if (key === yesterdayKey) return `ayer ${formatMontevideoTime(instant)}`
  return formatMontevideoShortDateTime(instant)
}

/**
 * Next scheduled review from the real schedule (weekdays 12:00 America/Montevideo,
 * weekends skipped): "hoy 12:00", "mañana 12:00", else the weekday name — so a
 * Friday shows "lunes 12:00".
 */
export function formatNextReviewLabel(now: Date = new Date()): string {
  const next = nextScheduledRunAt(now)
  const time = formatMontevideoTime(next)
  const nextKey = montevideoDayKey(next)
  const todayKey = montevideoDayKey(now)
  const tomorrowKey = montevideoDayKey(new Date(now.getTime() + MS_PER_DAY))
  if (nextKey === todayKey) return `hoy ${time}`
  if (nextKey === tomorrowKey) return `mañana ${time}`
  return `${WEEKDAYS_ES[montevideoParts(next).weekday]} ${time}`
}
