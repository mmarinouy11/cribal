/** Midnight (local) of the given date. */
export function startOfDay(date: Date): Date {
  const d = new Date(date)
  d.setHours(0, 0, 0, 0)
  return d
}

/** Midnight (local) of today. */
export function startOfToday(): Date {
  return startOfDay(new Date())
}

/** A new Date `days` calendar days after `date`. */
export function addDays(date: Date, days: number): Date {
  const d = new Date(date)
  d.setDate(d.getDate() + days)
  return d
}

/** True for Saturday/Sunday. */
export function isWeekend(date: Date): boolean {
  const day = date.getDay()
  return day === 0 || day === 6
}

// Montevideo is UTC-3 year-round (no DST since 2015). ARCE closing dates are
// parsed (parseUruguayanDate) and stored as the Montevideo WALL-CLOCK time whose
// UTC fields equal the wall numbers — e.g. a 12:00 Montevideo closing is stored as
// 2026-11-30T12:00:00.000Z. The real instant is 3h later (15:00Z). Comparing the
// stored value directly against a real UTC `now` would therefore treat a tender as
// closed up to 3h early, so every closing comparison must rebuild the true instant.
export const MONTEVIDEO_UTC_OFFSET_HOURS = 3

/** The true UTC instant (ms) of a stored closing date (Montevideo wall time). */
export function closingInstantMs(closing: Date): number {
  return Date.UTC(
    closing.getUTCFullYear(),
    closing.getUTCMonth(),
    closing.getUTCDate(),
    closing.getUTCHours() + MONTEVIDEO_UTC_OFFSET_HOURS,
    closing.getUTCMinutes(),
    closing.getUTCSeconds()
  )
}

/** Whether a stored closing date is already in the past at `now` (true UTC instant). */
export function isClosingInPast(closing: Date, now: Date = new Date()): boolean {
  return closingInstantMs(closing) < now.getTime()
}

const MS_PER_DAY = 24 * 60 * 60 * 1000

// A "civil day" is a calendar day encoded as a Date whose UTC fields are that day's
// Y/M/D at 00:00:00Z — the same encoding stored closing dates use (UTC fields = the
// Montevideo wall numbers). All day-level math below stays in this encoding so it is
// independent of the runtime's own timezone.

/**
 * The current Montevideo calendar day as a civil day. Montevideo is UTC-3, so the
 * wall date is the instant minus 3h (consistent with closingInstantMs). Use this
 * wherever "today" matters — never the server's local/UTC date.
 */
export function montevideoToday(now: Date = new Date()): Date {
  const shifted = new Date(now.getTime() - MONTEVIDEO_UTC_OFFSET_HOURS * 60 * 60 * 1000)
  return new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()))
}

/** The true UTC instant of Montevideo 00:00 today — lower bound for REAL-instant columns. */
export function montevideoStartOfTodayInstant(now: Date = new Date()): Date {
  return new Date(montevideoToday(now).getTime() + MONTEVIDEO_UTC_OFFSET_HOURS * 60 * 60 * 1000)
}

/** The civil day of a stored wall-time date (its UTC fields are the wall numbers). */
export function wallCivilDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
}

/** A civil day `n` days after `day` (UTC-encoded, so no local-timezone drift). */
export function addCivilDays(day: Date, n: number): Date {
  return new Date(day.getTime() + n * MS_PER_DAY)
}

/** True for Saturday/Sunday of a civil day (read in UTC, matching the encoding). */
export function isCivilWeekend(day: Date): boolean {
  const wd = day.getUTCDay()
  return wd === 0 || wd === 6
}

function pad2(value: number): string {
  return value.toString().padStart(2, '0')
}

/** "DD/MM/YYYY" of a stored wall-time date (UTC fields = wall numbers), or "—". */
export function formatWallDate(date: Date | null): string {
  if (!date) return '—'
  return `${pad2(date.getUTCDate())}/${pad2(date.getUTCMonth() + 1)}/${date.getUTCFullYear()}`
}

/**
 * "DD/MM/YYYY HH:mm" (24h) of a stored closing/tender date, or "—" when null.
 * Reads the UTC fields on purpose: ARCE dates are stored as the Montevideo wall
 * time (UTC fields = the wall numbers), so this is the single formatter for any
 * closing/tender date-time shown as text. It avoids Intl so it is immune to the
 * runtime's timezone and to ICU locale fallbacks that would render a.m./p.m.
 */
export function formatClosingDateTime(date: Date | null): string {
  if (!date) return '—'
  return (
    `${pad2(date.getUTCDate())}/${pad2(date.getUTCMonth() + 1)}/${date.getUTCFullYear()} ` +
    `${pad2(date.getUTCHours())}:${pad2(date.getUTCMinutes())}`
  )
}

/** "HH:mm" (24h) of a stored closing date (Montevideo wall time), or "" when null. */
export function formatClosingTime(date: Date | null): string {
  if (!date) return ''
  return `${pad2(date.getUTCHours())}:${pad2(date.getUTCMinutes())}`
}

/** "DD/MM" of a stored closing date (Montevideo wall time), or "" when null. */
export function formatClosingDayMonth(date: Date | null): string {
  if (!date) return ''
  return `${pad2(date.getUTCDate())}/${pad2(date.getUTCMonth() + 1)}`
}

/**
 * The lower bound to use in a Prisma filter `closingDate >= cutoff` to keep only
 * not-yet-closed opportunities, consistent with isClosingInPast (which the DB
 * cannot call). Since a stored closing is the Montevideo wall time and its true
 * instant is +3h, `closingDate >= now - 3h` ⇔ the real closing instant is >= now.
 */
export function closingCutoffForNow(now: Date = new Date()): Date {
  return new Date(now.getTime() - MONTEVIDEO_UTC_OFFSET_HOURS * 60 * 60 * 1000)
}
