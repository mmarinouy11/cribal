// Measures written in an award's free text ("Ofrecido": "INGCO 12 L, 1000 W,
// para agua y polvo, garantía 1 año"): a number WITH a unit, generic for any
// article. A number without a unit is never a measure, so model codes
// ("PK-2220", "CUO7018") are ignored. Pure, unit-tested.

import { parseArceNumber, plainText } from './text'

export type Dimension = 'power' | 'cooling' | 'volume' | 'mass' | 'length' | 'flow' | 'pressure' | 'time'

export interface Measure {
  value: number
  /** Normalised unit, as in conditions: W, KW, BTU/H, L, ML, KG, G, CM, MM, M, M3/H, PA, MES, AÑO. */
  unit: string
  dimension: Dimension
  /** As written ("12 L", "1600W"). */
  raw: string
  /** "garantía" right before it: a warranty term, not any duration. */
  warranty: boolean
}

/** Unit → normalised unit, dimension and factor to the dimension's base unit. */
const UNITS: Record<string, { unit: string; dimension: Dimension; factor: number }> = {
  W: { unit: 'W', dimension: 'power', factor: 1 },
  KW: { unit: 'KW', dimension: 'power', factor: 1000 },
  'BTU/H': { unit: 'BTU/H', dimension: 'cooling', factor: 1 },
  L: { unit: 'L', dimension: 'volume', factor: 1 },
  ML: { unit: 'ML', dimension: 'volume', factor: 0.001 },
  KG: { unit: 'KG', dimension: 'mass', factor: 1 },
  G: { unit: 'G', dimension: 'mass', factor: 0.001 },
  M: { unit: 'M', dimension: 'length', factor: 100 },
  CM: { unit: 'CM', dimension: 'length', factor: 1 },
  MM: { unit: 'MM', dimension: 'length', factor: 0.1 },
  'M3/H': { unit: 'M3/H', dimension: 'flow', factor: 1 },
  PA: { unit: 'PA', dimension: 'pressure', factor: 1 },
  MES: { unit: 'MES', dimension: 'time', factor: 1 },
  AÑO: { unit: 'AÑO', dimension: 'time', factor: 12 },
}

/** Written unit (plain text) → normalised unit. */
const ALIASES: [RegExp, string][] = [
  [/^kw$/, 'KW'],
  [/^w(atts?)?$/, 'W'],
  [/^btu(\/h)?$/, 'BTU/H'],
  [/^(l|lt|lts|litros?)$/, 'L'],
  [/^ml$/, 'ML'],
  [/^(kg|kilos?)$/, 'KG'],
  [/^(g|gr|gramos?)$/, 'G'],
  [/^m3\/h$/, 'M3/H'],
  [/^(m|mts|metros?)$/, 'M'],
  [/^cm$/, 'CM'],
  [/^mm$/, 'MM'],
  [/^(pa|pascal(es)?)$/, 'PA'],
  [/^(mes|meses)$/, 'MES'],
  [/^(ano|anos)$/, 'AÑO'],
]

// Number: "1.200" (thousands), "1,5" / "2.5" (decimals), "1600". Not glued to a
// letter or a hyphen before it (model codes: "PK-2220", "CUO7018").
const NUMBER = String.raw`\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:[.,]\d+)?`
const UNIT = String.raw`m3\s*\/\s*h|btu(?:\s*\/\s*h)?|kw|watts?|w|litros?|lts?|ml|l|kilos?|kg|gramos?|gr|g|metros?|mts|cm|mm|m|pascal(?:es)?|pa|meses|mes|anos|ano`
const MEASURE = new RegExp(String.raw`(?<![\p{L}\d.,\-/])(${NUMBER})\s*(${UNIT})(?![\p{L}\d])`, 'giu')

/** The unit's dimension and factor (to compare W with KW, L with ML…); null for an unknown unit. */
export function unitInfo(unit: string | null | undefined): { dimension: Dimension; factor: number } | null {
  if (!unit) return null
  const u = UNITS[unit]
  return u ? { dimension: u.dimension, factor: u.factor } : null
}

function normaliseUnit(written: string): string | null {
  const p = plainText(written).replace(/\s*\/\s*/g, '/')
  for (const [re, unit] of ALIASES) if (re.test(p)) return unit
  return null
}

/** Every measure (number + unit) in a free text, in order. */
export function extractMeasures(text: string | null | undefined): Measure[] {
  if (!text) return []
  const plain = plainText(text)
  const out: Measure[] = []
  for (const m of plain.matchAll(MEASURE)) {
    const unit = normaliseUnit(m[2])
    const value = parseArceNumber(m[1])
    if (!unit || value === null) continue
    const info = UNITS[unit]
    const start = m.index ?? 0
    const before = plain.slice(Math.max(0, start - 25), start)
    const after = plain.slice(start + m[0].length, start + m[0].length + 15)
    out.push({
      value,
      unit,
      dimension: info.dimension,
      raw: m[0].trim(),
      // "garantía 1 año" / "1 año de garantía".
      warranty: info.dimension === 'time' && (/garant/.test(before) || /^\s*(?:de\s+)?garant/.test(after)),
    })
  }
  return out
}
