// Formatting for REAL instants (run timestamps, "last review") in Montevideo local
// time. Montevideo is UTC-3 year-round (no DST since 2015), so the wall clock is the
// instant minus 3h. NOTE: this is for true instants only — ARCE closing dates use a
// different convention (the stored value already *is* the wall time) and must go
// through formatClosingDateTime, not these helpers.

const MONTEVIDEO_OFFSET_HOURS = 3

export interface MontevideoParts {
  year: number
  month: number // 0-11
  day: number
  hours: number
  minutes: number
  weekday: number // 0 = Sunday … 6 = Saturday
}

/** Montevideo wall-clock parts for a true UTC instant. */
export function montevideoParts(instant: Date): MontevideoParts {
  const shifted = new Date(instant.getTime() - MONTEVIDEO_OFFSET_HOURS * 60 * 60 * 1000)
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth(),
    day: shifted.getUTCDate(),
    hours: shifted.getUTCHours(),
    minutes: shifted.getUTCMinutes(),
    weekday: shifted.getUTCDay(),
  }
}

function pad2(value: number): string {
  return value.toString().padStart(2, '0')
}

/** "HH:mm" in Montevideo time. */
export function formatMontevideoTime(instant: Date): string {
  const p = montevideoParts(instant)
  return `${pad2(p.hours)}:${pad2(p.minutes)}`
}

/** "DD/MM HH:mm" in Montevideo time (no year — compact for tables). */
export function formatMontevideoShortDateTime(instant: Date): string {
  const p = montevideoParts(instant)
  return `${pad2(p.day)}/${pad2(p.month + 1)} ${pad2(p.hours)}:${pad2(p.minutes)}`
}

/** Montevideo calendar-day key "YYYY-MM-DD", for same-day / next-day comparisons. */
export function montevideoDayKey(instant: Date): string {
  const p = montevideoParts(instant)
  return `${p.year}-${pad2(p.month + 1)}-${pad2(p.day)}`
}
