import type { Citation } from './schema'
import type { StoredConditions } from './stored'
import { reconcileOpening, sameWall } from './requirements'
import { normalizeForQuote } from './verify'
import { spanishNumber } from './value-check'
import { isUyBusinessDay } from '@/lib/holidays-uy'

// Dates of the pliego against ARCE's (applied when reading, so a prórroga in
// ARCE moves them too; pure). A date that is ARCE's closing / opening is not
// "out of its citation": it is "según ARCE". A requirement deadline that is
// the pliego's own opening (even when the pliego has the year wrong —
// 1390749: 2025-12-18T11:00) or ARCE's opening but for the year becomes
// ARCE's opening. A relative deadline ("hasta 5 (cinco) días hábiles antes de
// la fecha prevista para la apertura" — 1373339) is calculated from the
// opening; the calculation wins over the model's value.

/** ARCE's own dates of the call (wall ISO, Montevideo). */
export interface ArceDates {
  closing: string | null
  opening: string | null
}

type Unit = 'habiles' | 'corridos'

/** A deadline written relative to the opening. */
export interface RelativeRule {
  days: number
  unit: Unit
  direction: 'before' | 'after'
}

const WORD_NUMBERS = new Map<string, number>()
for (let n = 1; n <= 90; n++) {
  const w = spanishNumber(n)
  if (w) WORD_NUMBERS.set(w, n)
}

const NUMBER = `(\\d{1,3}|${[...WORD_NUMBERS.keys()].sort((a, b) => b.length - a.length).join('|')})`
const RULE = new RegExp(
  `${NUMBER}\\s*(?:\\(\\s*[a-z0-9 ]+\\s*\\)\\s*)?dias?\\s+(habiles|corridos|calendario)\\s+` +
    `(antes|previos|previo|anteriores|anterior|despues|posteriores|posterior|siguientes|contados desde|a partir|desde)\\s*` +
    `(?:a|de|del)?\\s*(?:la\\s+)?(?:fecha\\s+(?:prevista|fijada|establecida|definida)?\\s*(?:para|de)\\s+(?:la\\s+|el\\s+)?)?(?:acto\\s+de\\s+)?apertura`
)

/** The relative rule of a quote, when it is anchored to the opening (null otherwise). Pure. */
export function relativeRule(quote: string): RelativeRule | null {
  const m = RULE.exec(normalizeForQuote(quote))
  if (!m) return null
  const days = /^\d+$/.test(m[1]) ? Number(m[1]) : (WORD_NUMBERS.get(m[1]) ?? NaN)
  if (!Number.isInteger(days) || days <= 0) return null
  const before = /^(antes|previos?|anteriores?)$/.test(m[3])
  return { days, unit: m[2] === 'habiles' ? 'habiles' : 'corridos', direction: before ? 'before' : 'after' }
}

const pad = (n: number) => String(n).padStart(2, '0')

/** A wall date ("YYYY-MM-DD") moved by N business days (Mon–Fri, no UY holidays) or calendar days. Pure. */
export function shiftWallDate(date: string, rule: RelativeRule): string {
  const [y, m, d] = date.slice(0, 10).split('-').map(Number)
  const day = new Date(Date.UTC(y, m - 1, d))
  const step = rule.direction === 'before' ? -1 : 1
  if (rule.unit === 'corridos') {
    day.setUTCDate(day.getUTCDate() + step * rule.days)
  } else {
    let left = rule.days
    while (left > 0) {
      day.setUTCDate(day.getUTCDate() + step)
      if (isUyBusinessDay(day)) left--
    }
  }
  return `${day.getUTCFullYear()}-${pad(day.getUTCMonth() + 1)}-${pad(day.getUTCDate())}`
}

/** "5 días hábiles antes de la apertura (21/12/2026 11:00, según ARCE)". */
export function ruleText(rule: RelativeRule, opening: string, source: 'ARCE' | 'PLIEGO'): string {
  const [date, time] = opening.split('T')
  const [y, m, d] = date.split('-')
  const unit = rule.unit === 'habiles' ? (rule.days === 1 ? 'día hábil' : 'días hábiles') : rule.days === 1 ? 'día corrido' : 'días corridos'
  return `${rule.days} ${unit} ${rule.direction === 'before' ? 'antes de' : 'después de'} la apertura (${d}/${m}/${y}${time ? ` ${time}` : ''}${
    source === 'ARCE' ? ', según ARCE' : ''
  })`
}

/** Same wall date and time but the year. */
function sameButYear(a: string, b: string): boolean {
  return a.slice(4) === b.slice(4) && a.slice(0, 4) !== b.slice(0, 4) && a.includes('T') === b.includes('T')
}

const ARCE: Citation['valueBasis'] = { kind: 'ARCE' }

/**
 * The conditions with their dates reconciled with ARCE (a copy; the stored
 * version is not changed). Pure.
 */
export function applyArceDates(c: StoredConditions, arce: ArceDates): StoredConditions {
  if (!arce.closing && !arce.opening && !c.dates.opening) return c
  const out = structuredClone(c)
  const opening = reconcileOpening(arce.opening, c.dates.opening ? { value: c.dates.opening.value } : null)
  const isArce = (value: string) =>
    (arce.closing !== null && sameWall(value, arce.closing)) || (arce.opening !== null && sameWall(value, arce.opening))

  /** A date and its citation, fixed in place; returns the value to keep. */
  const reconcile = (value: string, citation: Citation, opts: { deadline: boolean }): string => {
    // ARCE's closing / opening: valid, whatever the quote says.
    if (isArce(value)) {
      citation.valueVerified = true
      citation.valueBasis = ARCE
      return arce.opening && sameWall(value, arce.opening) && value.length < arce.opening.length ? arce.opening : value
    }
    // A deadline that is the opening (the pliego's own, or ARCE's but for the year) is ARCE's opening.
    if (opts.deadline && arce.opening) {
      const pliegoOpening = c.dates.opening?.value
      if ((pliegoOpening && sameWall(value, pliegoOpening)) || sameButYear(value, arce.opening)) {
        citation.valueVerified = true
        citation.valueBasis = ARCE
        return arce.opening
      }
    }
    // A deadline relative to the opening: calculated (the calculation wins).
    const rule = opening ? relativeRule(citation.quote) : null
    if (rule && opening) {
      const date = shiftWallDate(opening.value, rule)
      citation.valueVerified = true
      citation.valueBasis = { kind: 'CALCULATED', rule: ruleText(rule, opening.value, opening.source) }
      return value.slice(0, 10) === date ? value : date
    }
    return value
  }

  const d = out.dates
  if (d.siteVisit) d.siteVisit.value = reconcile(d.siteVisit.value, d.siteVisit.citation, { deadline: false })
  if (d.questionsDeadline) d.questionsDeadline.value = reconcile(d.questionsDeadline.value, d.questionsDeadline.citation, { deadline: true })
  // The pliego's opening is shown against ARCE's ("el pliego indica …"): only marked when it is ARCE's.
  if (d.opening && isArce(d.opening.value)) {
    d.opening.citation.valueVerified = true
    d.opening.citation.valueBasis = ARCE
  }
  for (const r of out.requirements) {
    if (r.dueAt) r.dueAt = reconcile(r.dueAt, r.citation, { deadline: true })
  }
  return out
}
