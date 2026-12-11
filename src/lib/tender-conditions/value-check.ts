import type { Citation, TenderConditionsData } from './schema'
import { normalizeForQuote } from './verify'

// The value must come from its citation: a quote that exists in the document
// but does not contain the date / number the model reported means the value
// was deduced or invented (production, 1389707: a site visit dated
// 2026-12-09 cited with a sentence that has no date). Those values are kept,
// marked valueVerified=false, shown as "Valor no encontrado en la cita" and
// left out of alerts, checklists and AI prompts. Pure.

const MONTHS = [
  ['enero'],
  ['febrero'],
  ['marzo'],
  ['abril'],
  ['mayo'],
  ['junio'],
  ['julio'],
  ['agosto'],
  ['setiembre', 'septiembre'],
  ['octubre'],
  ['noviembre'],
  ['diciembre'],
]

/** Whether a wall date / time ("2026-12-09" or "2026-12-09T10:00") is written in the quote. */
export function dateInQuote(wall: string, quote: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(wall)
  if (!m) return false
  const q = normalizeForQuote(quote)
  const [yyyy, mm, dd] = [m[1], Number(m[2]), Number(m[3])]
  const yy = yyyy.slice(2)
  const sep = '\\s*[/.-]\\s*'
  const numeric = new RegExp(`(?<!\\d)0?${dd}${sep}0?${mm}(?:${sep}(?:${yyyy}|${yy}))?(?!\\d)`)
  const iso = new RegExp(`${yyyy}-0?${mm}-0?${dd}(?!\\d)`)
  const months = MONTHS[mm - 1].join('|')
  const words = new RegExp(`(?<!\\d)0?${dd}(?:\\s*\\([a-z ]+\\))?\\s+de\\s+(?:${months})\\b`)
  const dateOk = numeric.test(q) || iso.test(q) || words.test(q)
  if (!dateOk) return false
  if (m[4] === undefined) return true
  const h = Number(m[4])
  const min = m[5]
  const clock = new RegExp(`(?<!\\d)0?${h}\\s*[:.h]\\s*${min}(?!\\d)`)
  const hours = min === '00' ? new RegExp(`(?<!\\d)0?${h}\\s*(?:hs?\\b|horas?\\b|hrs?\\b)`) : null
  return clock.test(q) || (hours?.test(q) ?? false)
}

const UNITS = ['', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve']
const TEENS = ['diez', 'once', 'doce', 'trece', 'catorce', 'quince', 'dieciseis', 'diecisiete', 'dieciocho', 'diecinueve']
const TWENTIES = ['veinte', 'veintiuno', 'veintidos', 'veintitres', 'veinticuatro', 'veinticinco', 'veintiseis', 'veintisiete', 'veintiocho', 'veintinueve']
const TENS = ['', '', '', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa']
const HUNDREDS = ['', 'ciento', 'doscientos', 'trescientos', 'cuatrocientos', 'quinientos', 'seiscientos', 'setecientos', 'ochocientos', 'novecientos']

/** Spanish words of 1–999, accents stripped ("trescientos sesenta y cinco"). */
export function spanishNumber(n: number): string | null {
  if (!Number.isInteger(n) || n < 1 || n > 999) return null
  if (n === 100) return 'cien'
  const h = Math.floor(n / 100)
  const rest = n % 100
  let low = ''
  if (rest >= 1 && rest <= 9) low = UNITS[rest]
  else if (rest >= 10 && rest <= 19) low = TEENS[rest - 10]
  else if (rest >= 20 && rest <= 29) low = TWENTIES[rest - 20]
  else if (rest >= 30) low = TENS[Math.floor(rest / 10)] + (rest % 10 ? ` y ${UNITS[rest % 10]}` : '')
  return [HUNDREDS[h], low].filter(Boolean).join(' ')
}

/** The numbers written in digits in a text: "1.250.000,50" → 1250000.5, "30" → 30. */
export function numbersIn(text: string): number[] {
  const out: number[] = []
  for (const raw of text.match(/\d{1,3}(?:[.\s]\d{3})+(?:,\d+)?|\d+(?:[.,]\d+)?/g) ?? []) {
    const grouped = /^\d{1,3}(?:[.\s]\d{3})+(?:,\d+)?$/.test(raw)
    const n = grouped ? Number(raw.replace(/[.\s]/g, '').replace(',', '.')) : Number(raw.replace(',', '.'))
    if (Number.isFinite(n)) out.push(n)
  }
  return out
}

/** Whether an integer (days) is in the quote, in digits or in words ("30", "treinta (30)"). */
export function numberInQuote(n: number, quote: string): boolean {
  if (numbersIn(quote).includes(n)) return true
  const words = spanishNumber(n)
  return words !== null && new RegExp(`\\b${words}\\b`).test(normalizeForQuote(quote))
}

/**
 * Whether the numbers of a text value (a max price "$ 1.200.000 IVA incluido")
 * are all in the quote. Null when the value has no number (nothing to check).
 */
export function textNumbersInQuote(value: string, quote: string): boolean | null {
  const wanted = numbersIn(value)
  if (wanted.length === 0) return null
  const found = numbersIn(quote)
  return wanted.every((n) => found.includes(n))
}

/** A value not written in its own citation, for the log. */
export interface ValueMismatch {
  field: string
  value: string
  quote: string
}

/**
 * Mark valueVerified on every dated / numeric fact (in place); returns how
 * many failed. `mismatches` collects them (field, value, quote) for the log.
 */
export function verifyValues(data: TenderConditionsData, mismatches: ValueMismatch[] = []): number {
  const mark = (field: string, value: string | number, citation: Citation, ok: boolean | null) => {
    if (ok === null) return
    citation.valueVerified = ok
    if (!ok) mismatches.push({ field, value: String(value), quote: citation.quote })
  }
  const d = data.dates
  for (const [name, field] of [['dates.siteVisit', d.siteVisit], ['dates.questionsDeadline', d.questionsDeadline], ['dates.opening', d.opening]] as const) {
    if (field) mark(name, field.value, field.citation, dateInQuote(field.value, field.citation.quote))
  }
  for (const [name, field] of [['dates.deliveryMaxDays', d.deliveryMaxDays], ['dates.offerValidityDays', d.offerValidityDays]] as const) {
    if (field) mark(name, field.value, field.citation, numberInQuote(field.value, field.citation.quote))
  }
  const max = data.quoting.maxPrice
  if (max) mark('quoting.maxPrice', max.value, max.citation, textNumbersInQuote(max.value, max.citation.quote))
  for (const r of data.requirements) {
    if (r.dueAt) mark(`requirements.${r.key}.dueAt`, r.dueAt, r.citation, dateInQuote(r.dueAt, r.citation.quote))
  }
  return mismatches.length
}

/** A cited value usable for alerts, checklists and prompts: null when it is not in its citation. */
export function trustedValue<T extends { citation: Citation }>(field: T | null): T | null {
  return field && field.citation.valueVerified !== false ? field : null
}
