// These format REAL instants (publication/detection/run timestamps, "today") in
// Montevideo local time, with an explicit timeZone so they never follow the
// server's UTC day. Stored ARCE wall-time dates (closing/opening/prórrogas/
// aclaraciones) must NOT go through here — use formatClosingDateTime / formatWallDate.
const TIME_ZONE = 'America/Montevideo'

/** DD/MM/YYYY in Montevideo time, or "—" when the date is null. */
export function formatDateDMY(date: Date | null): string {
  if (!date) return '—'
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: TIME_ZONE,
  }).format(new Date(date))
}

/** Long Spanish date in Montevideo time, e.g. "viernes, 25 de julio de 2026". */
export function formatSpanishDate(date: Date): string {
  return new Intl.DateTimeFormat('es-UY', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: TIME_ZONE,
  }).format(date)
}

/** DD/MM/YYYY HH:mm (24h) in Montevideo time, or "—" when null. */
export function formatDateTime(date: Date | null): string {
  if (!date) return '—'
  const d = new Date(date)
  const time = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: TIME_ZONE,
  }).format(d)
  return `${formatDateDMY(d)} ${time}`
}

/** Spanish relative time, e.g. "hace 2 horas", "hace 3 días". */
export function formatRelativeTime(date: Date | null): string {
  if (!date) return '—'
  const diffMs = Date.now() - new Date(date).getTime()
  const seconds = Math.round(diffMs / 1000)
  const minutes = Math.round(seconds / 60)
  const hours = Math.round(minutes / 60)
  const days = Math.round(hours / 24)

  if (seconds < 60) return 'hace unos segundos'
  if (minutes < 60) return `hace ${minutes} minuto${minutes === 1 ? '' : 's'}`
  if (hours < 24) return `hace ${hours} hora${hours === 1 ? '' : 's'}`
  if (days < 30) return `hace ${days} día${days === 1 ? '' : 's'}`

  const months = Math.round(days / 30)
  return `hace ${months} mes${months === 1 ? '' : 'es'}`
}

/** Human-readable duration between two dates, e.g. "1m 23s". */
export function formatDuration(start: Date | null, end: Date | null): string {
  if (!start || !end) return '—'
  const ms = new Date(end).getTime() - new Date(start).getTime()
  if (ms < 0) return '—'
  const totalSeconds = Math.round(ms / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  if (minutes === 0) return `${seconds}s`
  return `${minutes}m ${seconds}s`
}

/**
 * THE text cut of the app and of every e-mail: at a word boundary, without
 * leaving punctuation hanging, "…" only when it cut. "Comercialización y
 * distribución de electrodomésticos" (max 32) → "Comercialización y
 * distribución…". A single word longer than `max` is cut hard. Whitespace runs
 * collapse to one space.
 */
export function truncateAtWord(str: string, max: number): string {
  const text = str.replace(/\s+/g, ' ').trim()
  if (text.length <= max) return text
  const cut = text.slice(0, max + 1)
  const space = cut.lastIndexOf(' ')
  const head = space > 0 ? cut.slice(0, space) : text.slice(0, max)
  return `${head.replace(/[\s,;:.\-–—/(\[{«"'“‘¿¡]+$/u, '')}…`
}

/** Length of the classifier's one-sentence summary (the prompt asks for it; the code cuts at a word). */
export const SUMMARY_MAX_CHARS = 120

/**
 * A text the classifier stored cut at `max` characters mid-word (before the
 * cut moved to truncateAtWord): shown cut at its last whole word. Shorter
 * texts are left as they are.
 */
export function repairCutText(text: string, max: number): string {
  const t = text.trim()
  return t.length >= max && !/[.!?…)]$/.test(t) ? truncateAtWord(t, max - 1) : t
}
