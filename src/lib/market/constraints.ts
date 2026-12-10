// Item characteristics as CONDITIONS. ARCE writes, per characteristic of an
// item, either an exact value ("18000 BTU / H", "Si") or a condition ("Mayor o
// igual a 1200 W", "Rango de 20 a 32 L", "Valores posibles: CUARZO, HALOGENA",
// "Sin restricciones"). Convenios marco also suffix every label with " (*)"
// ("Características obligatorias"). Pure: parsing, normalisation, display.

import { extractMeasures, unitInfo, type Measure } from './measures'
import { parseArceNumber, plainText } from './text'

export type ConstraintKind = 'ANY' | 'EMPTY' | 'EQ' | 'GTE' | 'LTE' | 'GT' | 'LT' | 'RANGE' | 'ONE_OF'

export interface Constraint {
  kind: ConstraintKind
  /** The value as published. */
  raw: string
  /** GTE / LTE / GT / LT and a numeric EQ. */
  value?: number
  /** RANGE bounds. */
  min?: number
  max?: number
  /** Normalised unit ("W", "L", "MES", "AÑO", "BTU/H"…); null without one. */
  unit: string | null
  /** A textual EQ ("Si", "POLVO Y LIQUIDOS"). */
  text?: string
  /** ONE_OF options. */
  options?: string[]
}

/** Labels end in " (*)" when the characteristic is mandatory. */
const MANDATORY_SUFFIX = /\s*\(\*\)\s*$/

export function cleanLabel(label: string): string {
  return label.replace(MANDATORY_SUFFIX, '').replace(/\s+/g, ' ').trim()
}

/** Characteristics with clean labels (" (*)" removed); values kept as published. */
export function normalizeCharacteristics(characteristics: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [label, value] of Object.entries(characteristics ?? {})) {
    const clean = cleanLabel(label)
    if (clean) out[clean] = value.trim()
  }
  return out
}

export { parseArceNumber, plainText } from './text'

const UNIT_ALIASES: Record<string, string> = {
  w: 'W',
  watt: 'W',
  watts: 'W',
  kw: 'KW',
  l: 'L',
  lt: 'L',
  lts: 'L',
  litro: 'L',
  litros: 'L',
  ml: 'ML',
  cm: 'CM',
  m: 'M',
  mm: 'MM',
  mes: 'MES',
  meses: 'MES',
  ano: 'AÑO',
  anos: 'AÑO',
  pascal: 'PA',
  pa: 'PA',
  kg: 'KG',
  g: 'G',
}

/** "AÑOS" → "AÑO", "Litros" → "L", "BTU / H" → "BTU/H"; null for none. */
export function normalizeConstraintUnit(unit: string | null | undefined): string | null {
  if (!unit || !unit.trim()) return null
  const p = plainText(unit).replace(/\s*\/\s*/g, '/')
  return UNIT_ALIASES[p] ?? p.toUpperCase()
}

const NUM = String.raw`(\d[\d.,]*)`
const UNIT = String.raw`(?:\s+(.+))?`

function numberAndUnit(rest: string): { value: number; unit: string | null } | null {
  const m = new RegExp(String.raw`^${NUM}${UNIT}$`).exec(rest.trim())
  if (!m) return null
  // "60 X 60 CM X CM" is a dimension, not a number with a unit.
  if (m[2] && /^x\b/i.test(m[2].trim())) return null
  const value = parseArceNumber(m[1])
  return value === null ? null : { value, unit: normalizeConstraintUnit(m[2]) }
}

/** The condition a published characteristic value expresses. */
export function parseConstraint(rawValue: string | null | undefined): Constraint {
  const raw = (rawValue ?? '').trim()
  if (!raw) return { kind: 'EMPTY', raw, unit: null }
  const p = plainText(raw)

  const any = /^sin restricciones?(?:\s+(.+))?$/.exec(p)
  if (any) return { kind: 'ANY', raw, unit: normalizeConstraintUnit(any[1]) }

  const comparisons: [RegExp, ConstraintKind][] = [
    [/^mayor o igual (?:a|que)\s+(.+)$/, 'GTE'],
    [/^menor o igual (?:a|que)\s+(.+)$/, 'LTE'],
    [/^mayor (?:a|que)\s+(.+)$/, 'GT'],
    [/^menor (?:a|que)\s+(.+)$/, 'LT'],
  ]
  for (const [re, kind] of comparisons) {
    const m = re.exec(p)
    const nu = m ? numberAndUnit(m[1]) : null
    if (nu) return { kind, raw, value: nu.value, unit: nu.unit }
  }

  const range = new RegExp(String.raw`^(?:rango )?de ${NUM} a ${NUM}${UNIT}$`).exec(p)
  if (range) {
    const min = parseArceNumber(range[1])
    const max = parseArceNumber(range[2])
    if (min !== null && max !== null) return { kind: 'RANGE', raw, min, max, unit: normalizeConstraintUnit(range[3]) }
  }

  const oneOf = /^valores posibles:?\s*(.+)$/i.exec(raw.replace(/\s+/g, ' '))
  if (oneOf) {
    const options = oneOf[1]
      .split(/\s*,\s*/)
      .map((o) => o.trim())
      .filter(Boolean)
    return { kind: 'ONE_OF', raw, options, unit: null }
  }

  const numeric = numberAndUnit(raw)
  if (numeric) return { kind: 'EQ', raw, value: numeric.value, unit: numeric.unit }
  return { kind: 'EQ', raw, text: raw, unit: null }
}

/** ANY and EMPTY say nothing about the item: hidden by default. */
export function isInformative(c: Constraint): boolean {
  return c.kind !== 'ANY' && c.kind !== 'EMPTY'
}

function num(n: number): string {
  return n.toLocaleString('es-UY', { maximumFractionDigits: 2 })
}

/** "BTU/H" → "BTU/h"; others as normalised. */
function unitText(unit: string | null): string {
  if (!unit) return ''
  return ` ${unit.replace(/\/([A-Z])$/, (_, c: string) => `/${c.toLowerCase()}`)}`
}

function lowerText(text: string): string {
  const t = text.trim()
  if (/^s[ií]$/i.test(t)) return 'sí'
  if (/^no$/i.test(t)) return 'no'
  // All-caps values read better in lower case ("POLVO Y LIQUIDOS" → "polvo y liquidos").
  return t === t.toUpperCase() ? t.toLowerCase() : t
}

/**
 * One characteristic, readable: "Potencia ≥ 1.200 W", "Capacidad del deposito
 * 20–32 L", "Tipo: polvo y liquidos", "Tipo: cuarzo o halogena", "Potencia
 * 18.000 BTU/h", "A supergas: sí"; ANY → "Ancho: sin restricciones", EMPTY → the
 * label alone.
 */
export function conditionText(label: string, c: Constraint): string {
  const l = cleanLabel(label)
  switch (c.kind) {
    case 'GTE':
      return `${l} ≥ ${num(c.value ?? 0)}${unitText(c.unit)}`
    case 'LTE':
      return `${l} ≤ ${num(c.value ?? 0)}${unitText(c.unit)}`
    case 'GT':
      return `${l} > ${num(c.value ?? 0)}${unitText(c.unit)}`
    case 'LT':
      return `${l} < ${num(c.value ?? 0)}${unitText(c.unit)}`
    case 'RANGE':
      return `${l} ${num(c.min ?? 0)}–${num(c.max ?? 0)}${unitText(c.unit)}`
    case 'ONE_OF': {
      const opts = (c.options ?? []).map(lowerText)
      const list = opts.length > 1 ? `${opts.slice(0, -1).join(', ')} o ${opts[opts.length - 1]}` : (opts[0] ?? '')
      return `${l}: ${list}`
    }
    case 'EQ':
      return c.text !== undefined ? `${l}: ${lowerText(c.text)}` : `${l} ${num(c.value ?? 0)}${unitText(c.unit)}`
    case 'ANY':
      return `${l}: sin restricciones`
    case 'EMPTY':
      return l
  }
}

export interface ItemConditions {
  /** Informative conditions, ranked (measured first), readable. */
  shown: string[]
  /** ANY / EMPTY ones ("ver todas (N)"). */
  hidden: string[]
}

// Shown but never used to tell items apart; also ranked last.
const LOW_PRIORITY = new Set(['color', 'colour', 'marca', 'modelo', 'resumen'])

/** The item's characteristics as conditions to show, ANY / EMPTY apart. */
export function itemConditions(characteristics: Record<string, string> | undefined): ItemConditions {
  const entries = Object.entries(normalizeCharacteristics(characteristics)).map(([label, value]) => ({
    label,
    c: parseConstraint(value),
  }))
  // Stored as jsonb the table order is lost: measured conditions first, then text, brand/colour last.
  const rank = (e: { label: string; c: Constraint }) =>
    LOW_PRIORITY.has(plainText(e.label)) ? 2 : e.c.value !== undefined || e.c.min !== undefined ? 0 : 1
  const shown = entries.filter((e) => isInformative(e.c)).sort((a, b) => rank(a) - rank(b))
  const hidden = entries.filter((e) => !isInformative(e.c))
  return {
    shown: shown.map((e) => conditionText(e.label, e.c)),
    hidden: hidden.map((e) => conditionText(e.label, e.c)),
  }
}

// --- Matching award values against the item's conditions (MKT: convenios marco) ---

/**
 * `value` (in `from` units) expressed in `to` units; null when the units cannot
 * be compared (different dimensions: W vs L). A missing unit on either side
 * compares the bare numbers ("Menor o igual a 2" hornallas vs "2"). Units and
 * dimensions: lib/market/measures.ts (W/KW, L/ML, CM/M/MM, MES/AÑO, KG/G…).
 */
export function convertUnit(value: number, from: string | null, to: string | null): number | null {
  if (!from || !to || from === to) return value
  const a = unitInfo(from)
  const b = unitInfo(to)
  if (!a || !b || a.dimension !== b.dimension) return null
  return (value * a.factor) / b.factor
}

export type ConditionCheck = 'met' | 'failed' | 'unknown'

/** Values compared as text: case and accents ignored, units glued ("18000 BTU / H" = "18000 btu/h"). */
function textKey(text: string): string {
  return plainText(text).replace(/\s*\/\s*/g, '/')
}

/**
 * Whether an awarded value meets a condition of the pliego. EQ and ONE_OF
 * compare text without case or accents (a numeric EQ compares number and unit);
 * GTE / LTE / GT / LT / RANGE convert simple units (W/KW, L/ML, CM/M, MES/AÑO).
 * 'unknown' when the awarded value cannot be read as what the condition needs.
 */
export function checkCondition(c: Constraint, awardedValue: string): ConditionCheck {
  const got = parseConstraint(awardedValue)
  if (got.kind === 'EMPTY') return 'unknown'
  switch (c.kind) {
    case 'ANY':
    case 'EMPTY':
      return 'met'
    case 'EQ': {
      if (c.value !== undefined && got.kind === 'EQ' && got.value !== undefined) {
        const v = convertUnit(got.value, got.unit, c.unit)
        return v === null ? 'failed' : Math.abs(v - c.value) < 1e-9 ? 'met' : 'failed'
      }
      return textKey(awardedValue) === textKey(c.raw) ? 'met' : 'failed'
    }
    case 'ONE_OF':
      return (c.options ?? []).some((o) => textKey(o) === textKey(awardedValue)) ? 'met' : 'failed'
    default: {
      if (got.kind !== 'EQ' || got.value === undefined) return 'unknown'
      const v = convertUnit(got.value, got.unit, c.unit)
      if (v === null) return 'unknown'
      const ok =
        c.kind === 'GTE'
          ? v >= (c.value ?? 0)
          : c.kind === 'LTE'
            ? v <= (c.value ?? 0)
            : c.kind === 'GT'
              ? v > (c.value ?? 0)
              : c.kind === 'LT'
                ? v < (c.value ?? 0)
                : v >= (c.min ?? 0) && v <= (c.max ?? 0)
      return ok ? 'met' : 'failed'
    }
  }
}

/** The condition (or value) alone, for reasons: "≥ 1.200 W", "20–32 L", "900 W", "cuarzo o halogena". */
export function conditionOnly(label: string, c: Constraint): string {
  const full = conditionText(label, c)
  return full.slice(cleanLabel(label).length).replace(/^:\s*/, '').trim()
}

export interface ItemCondition {
  label: string
  /** plainText(label): the key award characteristics are matched by. */
  key: string
  constraint: Constraint
}

/** The item's conditions used for matching: informative ones, brand / model / colour aside. */
export function matchingConditions(characteristics: Record<string, string> | undefined): ItemCondition[] {
  return Object.entries(normalizeCharacteristics(characteristics))
    .map(([label, value]) => ({ label, key: plainText(label), constraint: parseConstraint(value) }))
    .filter((c) => isInformative(c.constraint) && !LOW_PRIORITY.has(c.key))
}

export type CheckStatus = 'met' | 'failed' | 'no-data'

/** One condition of the item against one award line (the tooltip of the match text). */
export interface ConditionCheckDetail {
  label: string
  /** The condition alone: "≥ 1.200 W", "3–19 L". */
  condition: string
  status: CheckStatus
  /** The value used ("1.000 W"), null without data. */
  value: string | null
  /** Taken from the offered text ("según lo ofrecido"), not from the award's characteristics. */
  inferred: boolean
}

export interface LineMatch {
  /** Conditions met (reported or inferred). */
  met: number
  /** Conditions of the item (informative). */
  total: number
  /** Why it is not comparable ("Potencia 900 W no cumple ≥ 1.200 W"); empty when comparable. */
  failures: string[]
  /** Conditions with data (met or failed): "Cumple N de M condiciones verificables". */
  verifiable?: number
  /** Of those, how many come from the offered text. */
  inferred?: number
  /** Per condition: met / failed / no data. */
  checks?: ConditionCheckDetail[]
}

/**
 * A classic pliego of exact values (e.g. "Potencia 18000 BTU / H"): every
 * characteristic (brand / model / colour aside) is an exact value, with no
 * "Sin restricciones" or empty rows. Such items keep the exact matching (a
 * missing value disqualifies); any other item is matched by conditions.
 */
export function isExactPliego(characteristics: Record<string, string> | undefined): boolean {
  return Object.entries(normalizeCharacteristics(characteristics))
    .filter(([label]) => !LOW_PRIORITY.has(plainText(label)))
    .every(([, value]) => parseConstraint(value).kind === 'EQ')
}

/** "1000 W" for a measure, written so parseConstraint reads it back (decimal comma). */
function measureText(m: Measure): string {
  return `${String(m.value).replace('.', ',')} ${m.unit}`
}

/**
 * The measure of the offered text that can stand for a condition the award
 * does not report, or null. Only when the condition's dimension (power,
 * volume…) is UNIQUE among the item's numeric conditions — otherwise "12 L"
 * could be a capacity or another volume — and the text has a single value of
 * that dimension. A duration counts only for a warranty condition and when the
 * text says "garantía" next to it.
 */
function inferredMeasure(c: ItemCondition, conditions: readonly ItemCondition[], measures: readonly Measure[]): Measure | null {
  const dim = unitInfo(c.constraint.unit)?.dimension
  if (!dim) return null
  const sameDimension = conditions.filter((o) => unitInfo(o.constraint.unit)?.dimension === dim)
  if (sameDimension.length !== 1) return null
  const candidates = measures.filter(
    (m) => m.dimension === dim && (dim !== 'time' || (m.warranty && /garant/.test(c.key)))
  )
  const values = new Set(candidates.map((m) => convertUnit(m.value, m.unit, c.constraint.unit)))
  return values.size === 1 ? candidates[0] : null
}

/** "Potencia 1.000 W", "Capacidad 3–19 L", but "Tipo: halogena" for a text value. */
function labelled(label: string, value: string): string {
  return /^[≥≤<>\d]/.test(value) ? `${label} ${value}` : `${label}: ${value}`
}

/**
 * The single "Valores posibles" option the offered text names as a whole word
 * (case and accents ignored: "Halógena" = "halogena"), or null. Only to MEET the
 * condition: an option that is not named says nothing.
 */
function inferredOption(c: ItemCondition, offered: string | null | undefined): string | null {
  if (c.constraint.kind !== 'ONE_OF' || !offered) return null
  const text = ` ${plainText(offered).replace(/[^\p{L}\d]+/gu, ' ')} `
  const named = (c.constraint.options ?? []).filter((o) => {
    const word = plainText(o).replace(/[^\p{L}\d]+/gu, ' ').trim()
    return word.length > 0 && text.includes(` ${word} `)
  })
  return named.length === 1 ? named[0] : null
}

/**
 * An award line against the item's conditions. A condition the award reports
 * in its characteristics is checked as reported; one it does not report is
 * checked against a measure of the offered text when it can be read without
 * ambiguity ("según lo ofrecido", see inferredMeasure); otherwise it has no
 * data, which never disqualifies. A value that does not meet its condition
 * does. EMPTY and ANY are no restriction and are not among `conditions`.
 */
export function matchAwardCharacteristics(
  conditions: readonly ItemCondition[],
  awardCharacteristics: Record<string, string> | undefined,
  offered?: string | null
): LineMatch {
  const award = new Map(
    Object.entries(normalizeCharacteristics(awardCharacteristics)).map(([label, value]) => [plainText(label), value])
  )
  const measures = extractMeasures(offered)
  const failures: string[] = []
  const checks: ConditionCheckDetail[] = []
  for (const c of conditions) {
    const condition = conditionOnly(c.label, c.constraint)
    const reported = award.get(c.key)?.trim()
    const measure = reported ? null : inferredMeasure(c, conditions, measures)
    // A "Valores posibles" option named in the offered text ("Estufa Halógena …").
    const option = reported || measure ? null : inferredOption(c, offered)
    const valueText = reported ?? (measure ? measureText(measure) : option)
    const check = valueText ? checkCondition(c.constraint, valueText) : 'unknown'
    const shown = valueText ? conditionOnly(c.label, parseConstraint(valueText)) : null
    const status: CheckStatus = check === 'met' ? 'met' : check === 'failed' ? 'failed' : 'no-data'
    const inferred = (measure !== null || option !== null) && status !== 'no-data'
    checks.push({ label: c.label, condition, status, value: status === 'no-data' ? null : shown, inferred })
    if (status === 'failed') {
      failures.push(`${labelled(c.label, shown ?? '')}${inferred ? ' (según lo ofrecido)' : ''} no cumple ${condition}`)
    }
  }
  const met = checks.filter((k) => k.status === 'met').length
  return {
    met,
    total: conditions.length,
    failures,
    verifiable: checks.filter((k) => k.status !== 'no-data').length,
    inferred: checks.filter((k) => k.inferred).length,
    checks,
  }
}
