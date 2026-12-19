import { truncateAtWord } from '@/lib/format'
import type { Citation } from './schema'
import { normalizeForQuote } from './verify'

// AJUSTES1 Part 6: a site visit without a fixed date. Pliegos often give a
// schedule instead ("lunes a viernes de 8 a 13", "coordinar con el
// Departamento de Compras", "previa coordinación al tel. …"); the model still
// has to report a wall date, which its citation does not contain, so the value
// is marked valueVerified=false and the ficha showed a struck date. When the
// citation has no date at all, the visit is that text, shown as is and never
// treated as due. Decided at read time from the stored citation. Pure.

const MONTHS = 'enero|febrero|marzo|abril|mayo|junio|julio|agosto|setiembre|septiembre|octubre|noviembre|diciembre'
const DATE_PATTERNS = [
  /(?<![\d.,])\d{1,2}\s*[/-]\s*\d{1,2}(?:\s*[/-]\s*\d{2,4})?(?![\d.,])/u, // 15/12, 15-12-2026
  /(?<!\d)\d{1,2}\.\d{1,2}\.\d{2,4}(?!\d)/u, // 15.12.2026 (not "13.30")
  /\b\d{4}-\d{1,2}-\d{1,2}\b/u, // 2026-12-15
  new RegExp(`(?<!\\d)\\d{1,2}(?:\\s*\\([a-z ]+\\))?\\s+de\\s+(?:${MONTHS})\\b`), // 15 de diciembre
]

/** Whether a text names a concrete calendar date ("15/12", "15 de diciembre", "2026-12-15"). */
export function textHasDate(text: string): boolean {
  const q = normalizeForQuote(text)
  return DATE_PATTERNS.some((re) => re.test(q))
}

const DAY = '(?:lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bados?|domingos?)'
// Longest suffix first ("horas" before "h").
const TIME = '\\d{1,2}(?:[:.]\\d{2})?(?:\\s*(?:horas?|hrs?\\.?|hs?\\.?)(?![a-z]))?'
// "lunes a viernes de 8 a 13", "de 8:00 a 13:00 hs", "entre las 9 y las 12", "9:00 a 12:00".
const SCHEDULE = new RegExp(
  `(?:(?:de\\s+)?${DAY}(?:\\s+(?:a|y)\\s+${DAY})?\\s*,?\\s*)?` +
    `(?:(?:de|entre)\\s+(?:las\\s+)?${TIME}\\s*(?:a|y|-|–)\\s*(?:las\\s+)?${TIME}` +
    `|\\d{1,2}[:.]\\d{2}\\s*(?:hs?\\.?)?\\s*(?:a|-|–)\\s*\\d{1,2}[:.]\\d{2}(?:\\s*(?:horas?|hrs?\\.?|hs?\\.?)(?![a-z]))?)`,
  'iu'
)

/** The schedule written in a text ("lunes a viernes de 8 a 13"), or null. */
export function scheduleIn(text: string): string | null {
  const m = SCHEDULE.exec(text)
  return m ? m[0].trim().replace(/[\s,]+$/u, '') : null
}

const VISIT_TEXT_MAX_CHARS = 180

/** The citation's text as shown: spaces collapsed, cut by word. */
function visitText(quote: string): string {
  return truncateAtWord(quote.replace(/\s+/g, ' ').trim(), VISIT_TEXT_MAX_CHARS)
}

export type VisitView =
  /** A concrete date (wall ISO) and the schedule of its citation, if any; struck when not in its citation. */
  | { kind: 'date'; value: string; schedule: string | null; unverified: boolean }
  /** No date at all: the pliego's text, shown as is and never due. */
  | { kind: 'text'; text: string }

/**
 * How to show a cited visit (the conditions' siteVisit, or a VISITA
 * requirement's dueAt with its citation). A date whose citation has no date
 * at all and that was not confirmed (valueVerified=false, no ARCE / calculated
 * basis) is a schedule: kind 'text'. Otherwise the date, as before. Pure.
 */
export function visitView(value: string | null, citation: Citation): VisitView | null {
  const quote = citation.quote ?? ''
  const noDate = !textHasDate(quote) && citation.valueVerified === false && !citation.valueBasis
  if (noDate) return quote.trim() ? { kind: 'text', text: visitText(quote) } : null
  if (!value) return null
  const unverified = citation.valueVerified === false
  return { kind: 'date', value, schedule: unverified ? null : scheduleIn(quote), unverified }
}
