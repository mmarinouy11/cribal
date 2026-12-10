import type { AwardLine, TenderItem } from '@/lib/scraper/arce-parser'
import {
  cleanLabel,
  conditionOnly,
  isExactPliego,
  itemConditions,
  matchAwardCharacteristics,
  matchingConditions,
  normalizeCharacteristics,
  parseConstraint,
  type ConditionCheckDetail,
  type LineMatch,
} from './constraints'

// Matching past award lines to a tender item, and the price references shown
// per item in the Mercado tab. Pure: no Prisma, no network.
//
//  exact       same article code AND the same normalised key characteristics
//              ("18000 BTU / H" → btu_h:18000, "60 X 60 CM X CM" → 60x60cm,
//              "20 KG" → kg:20). Colour is shown but never matched on.
//  sameArticle same code, different or unknown characteristics.
//  excluded    same code but not usable as a price: labour charges / hourly /
//              unpriced lines, a unit or a currency that cannot be compared.
// Lines of other article codes are not returned at all.

/** An award line with the award's own facts (where/when it was adjudicated). */
export interface MarketLine extends AwardLine {
  /** ARCE id of the adjudication page. */
  awardId: string
  url: string
  /** ISO purchase/resolution date of the award, when known. */
  date: string | null
  organismo: string | null
  /**
   * How it matched the item's conditions (set by groupAwardLines): conditions
   * met / total, and why it is not comparable (sameArticle) when it is not.
   */
  match?: LineMatch
}

export type ExclusionReason = 'kind' | 'no_price' | 'unit' | 'currency'

export interface AwardGroups {
  exact: MarketLine[]
  sameArticle: MarketLine[]
  excluded: { line: MarketLine; reason: ExclusionReason }[]
}

export interface ReferenceStats {
  unit: string
  currency: string
  n: number
  median: number
  min: number
  max: number
  /** The newest price (by award date). */
  last: { date: string | null; price: number }
}

// Characteristics shown but never used to tell items apart.
const IGNORED_LABELS = new Set(['color', 'colour', 'marca', 'modelo'])

function plain(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * A number as ARCE writes it: "18.000" → 18000 (thousands), "1.40" → 1.4,
 * "2,50" → 2.5, "1.234,5" → 1234.5.
 */
export function parseLooseNumber(raw: string): number | null {
  const t = raw.trim()
  if (!/^\d[\d.,]*$/.test(t)) return null
  let n: number
  if (t.includes(',')) n = Number(t.replace(/\./g, '').replace(',', '.'))
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) n = Number(t.replace(/\./g, ''))
  else n = Number(t)
  return Number.isFinite(n) ? n : null
}

function unitKey(unit: string): string {
  return plain(unit)
    .replace(/\s*\/\s*/g, '_')
    .replace(/\s+/g, '')
}

const NUM = String.raw`\d[\d.,]*`

/**
 * Normalised value of one characteristic, for matching:
 *  - dimensions "60 X 60 CM X CM" → "60x60cm", "1.40 X 1.40 X 0.50 M" → "1.4x1.4x0.5m";
 *  - a number with a unit "18000 BTU / H" → "btu_h:18000", "20 KG" → "kg:20";
 *  - anything else: lower-case text without accents ("BOLSA" → "bolsa").
 */
export function normalizeCharacteristicValue(value: string): string {
  const v = plain(value)
  const dims = new RegExp(String.raw`^(${NUM})\s*x\s*(${NUM})(?:\s*x\s*(${NUM}))?\s*([a-z]+)?`).exec(v)
  if (dims) {
    const nums = [dims[1], dims[2], dims[3]].filter((x): x is string => Boolean(x)).map((x) => parseLooseNumber(x))
    if (nums.every((x) => x !== null)) return `${nums.join('x')}${dims[4] ?? ''}`
  }
  const withUnit = new RegExp(String.raw`^(${NUM})\s*([^\d\s.,].*)$`).exec(v)
  if (withUnit) {
    const n = parseLooseNumber(withUnit[1])
    if (n !== null) return `${unitKey(withUnit[2])}:${n}`
  }
  const bare = parseLooseNumber(v)
  if (bare !== null) return String(bare)
  return v
}

/** The characteristics used for matching: normalised label → normalised value. */
export function keyCharacteristics(characteristics: Record<string, string> | undefined): Map<string, string> {
  const out = new Map<string, string>()
  for (const [label, value] of Object.entries(characteristics ?? {})) {
    const key = plain(cleanLabel(label))
    if (!key || IGNORED_LABELS.has(key) || !value.trim()) continue
    out.set(key, normalizeCharacteristicValue(value))
  }
  return out
}

const UNIT_ALIASES: Record<string, string> = {
  unidad: 'UNIDAD',
  unidades: 'UNIDAD',
  un: 'UNIDAD',
  u: 'UNIDAD',
  unid: 'UNIDAD',
  kg: 'KG',
  kilo: 'KG',
  kilos: 'KG',
  kilogramo: 'KG',
  kilogramos: 'KG',
  m2: 'M2',
  'metro cuadrado': 'M2',
  'metros cuadrados': 'M2',
  m3: 'M3',
  'metro cubico': 'M3',
  'metros cubicos': 'M3',
  lt: 'LITRO',
  lts: 'LITRO',
  litro: 'LITRO',
  litros: 'LITRO',
  hora: 'HORA',
  horas: 'HORA',
}

/** Unit of measure normalised for comparison ("Unidades" → "UNIDAD"); null when unknown. */
export function normalizeUnit(unit: string | null | undefined): string | null {
  if (!unit || !unit.trim()) return null
  const p = plain(unit)
  return UNIT_ALIASES[p] ?? p.toUpperCase()
}

function newestFirst(a: MarketLine, b: MarketLine): number {
  if (a.date === b.date) return 0
  if (a.date === null) return 1
  if (b.date === null) return -1
  return a.date < b.date ? 1 : -1
}

/**
 * The award lines of `tenderItem`'s article, grouped as exact / sameArticle /
 * excluded (see the module comment), each newest first.
 */
export function groupAwardLines(tenderItem: TenderItem, lines: readonly MarketLine[]): AwardGroups {
  const groups: AwardGroups = { exact: [], sameArticle: [], excluded: [] }
  if (!tenderItem.articleCode) return groups
  const wanted = keyCharacteristics(tenderItem.characteristics)
  // Conditions of the item ("Mayor o igual a 1200 W", "Rango de 20 a 32 L"…).
  // When all of them are exact values (e.g. "18000 BTU / H") the exact
  // matching below is kept as it always was.
  const conditions = matchingConditions(tenderItem.characteristics)
  const exactOnly = isExactPliego(tenderItem.characteristics)
  const itemChars = normalizeCharacteristics(tenderItem.characteristics)
  const wantedLabels = new Map(Object.keys(itemChars).map((label) => [plain(label), label]))
  const tenderUnit = normalizeUnit(tenderItem.unit)
  const tenderCurrency = tenderItem.currency ?? null

  for (const line of lines) {
    if (line.articleCode !== tenderItem.articleCode) continue
    if (line.kind !== 'article') {
      groups.excluded.push({ line, reason: line.unitPriceNoTax === null && line.kind === 'other' ? 'no_price' : 'kind' })
      continue
    }
    if (line.unitPriceNoTax === null) {
      groups.excluded.push({ line, reason: 'no_price' })
      continue
    }
    const lineUnit = normalizeUnit(line.unit)
    if (tenderUnit && lineUnit && tenderUnit !== lineUnit) {
      groups.excluded.push({ line, reason: 'unit' })
      continue
    }
    if (tenderCurrency && line.currency !== tenderCurrency) {
      groups.excluded.push({ line, reason: 'currency' })
      continue
    }
    let match: LineMatch
    if (exactOnly) {
      // Classic exact pliego: same normalised value, a missing one disqualifies; no inference.
      const got = keyCharacteristics(line.characteristics)
      const awardValues = new Map(
        Object.entries(normalizeCharacteristics(line.characteristics)).map(([label, value]) => [plain(label), value])
      )
      const failures: string[] = []
      const checks: ConditionCheckDetail[] = []
      for (const [key, value] of wanted) {
        const label = wantedLabels.get(key) ?? key
        const required = conditionOnly(label, parseConstraint(itemChars[label] ?? ''))
        const awarded = awardValues.get(key)
        const shown = awarded ? conditionOnly(label, parseConstraint(awarded)) : null
        const status = got.get(key) === value ? 'met' : awarded ? 'failed' : 'no-data'
        checks.push({ label, condition: required, status, value: shown, inferred: false })
        if (status === 'failed') failures.push(`${label} ${shown} no cumple ${required}`)
        if (status === 'no-data') failures.push(`${label}: no informada`)
      }
      const met = checks.filter((k) => k.status === 'met').length
      match = {
        met,
        total: wanted.size,
        failures,
        verifiable: checks.filter((k) => k.status !== 'no-data').length,
        inferred: 0,
        checks,
      }
    } else {
      match = matchAwardCharacteristics(conditions, line.characteristics, line.variation)
    }
    const withMatch: MarketLine = { ...line, match }
    ;(match.failures.length === 0 ? groups.exact : groups.sameArticle).push(withMatch)
  }

  groups.exact.sort(newestFirst)
  groups.sameArticle.sort(newestFirst)
  groups.excluded.sort((a, b) => newestFirst(a.line, b.line))
  return groups
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

/**
 * Price references of a group, one per unit + currency (never mixed), largest
 * sample first: median, last (newest), min–max and n. Only 'article' lines
 * with a unit price count.
 */
export function referenceStats(lines: readonly MarketLine[]): ReferenceStats[] {
  const buckets = new Map<string, MarketLine[]>()
  for (const line of lines) {
    if (line.kind !== 'article' || line.unitPriceNoTax === null) continue
    const unit = normalizeUnit(line.unit) ?? 'SIN UNIDAD'
    const key = `${line.currency}|${unit}`
    const list = buckets.get(key) ?? []
    list.push(line)
    buckets.set(key, list)
  }
  const out: ReferenceStats[] = []
  for (const [key, list] of buckets) {
    const [currency, unit] = key.split('|')
    const prices = list.map((l) => l.unitPriceNoTax as number).sort((a, b) => a - b)
    const mid = Math.floor(prices.length / 2)
    const median = prices.length % 2 ? prices[mid] : (prices[mid - 1] + prices[mid]) / 2
    const newest = [...list].sort(newestFirst)[0]
    out.push({
      unit,
      currency,
      n: prices.length,
      median: round2(median),
      min: prices[0],
      max: prices[prices.length - 1],
      last: { date: newest.date, price: newest.unitPriceNoTax as number },
    })
  }
  return out.sort((a, b) => b.n - a.n || (a.currency === 'UYU' ? -1 : 1))
}

/**
 * A characteristic for display: "18000 BTU / H" → "18.000 BTU/h", "20 KG" →
 * "20 KG"; other values unchanged.
 */
export function displayCharacteristicValue(value: string): string {
  const m = new RegExp(String.raw`^(${NUM})\s*([^\d\s.,].*)$`).exec(value.trim())
  if (!m) return value.trim()
  const n = parseLooseNumber(m[1])
  if (n === null || /x/i.test(m[2].split(' ')[0] ?? '')) return value.trim()
  const unit = m[2]
    .replace(/\s*\/\s*/g, '/')
    .replace(/\/([A-Z])$/, (_, c: string) => `/${c.toLowerCase()}`)
  return `${n.toLocaleString('es-UY', { maximumFractionDigits: 2 })} ${unit}`
}

/**
 * "Potencia 18.000 BTU/h · Tipo: split", "Potencia ≥ 1.200 W · Capacidad del
 * deposito 20–32 L": the informative conditions of an item, readable (" (*)"
 * stripped; "Sin restricciones" and empty values left out; brand/colour last).
 * For headers, descriptions and award lines; see lib/market/constraints.ts.
 */
export function characteristicsLabel(characteristics: Record<string, string> | undefined, max = 3): string {
  return itemConditions(characteristics).shown.slice(0, max).join(' · ')
}

// --- Outliers -------------------------------------------------------------------

/** Below this many prices in a block nothing is flagged (too few to judge). */
export const OUTLIER_MIN_N = 4
/** A price under LOW × median or over HIGH × median of its block is an outlier. */
export const OUTLIER_LOW = 0.5
export const OUTLIER_HIGH = 2

function medianOf(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/**
 * Indexes (into `lines`) of the atypical prices of an exact block: per unit +
 * currency, when it has at least OUTLIER_MIN_N article prices, every price
 * below 0.5 × or above 2 × the median of ALL of them. Generic: no rule depends
 * on the article.
 */
export function outlierIndexes(lines: readonly MarketLine[]): number[] {
  const buckets = new Map<string, number[]>()
  lines.forEach((line, i) => {
    if (line.kind !== 'article' || line.unitPriceNoTax === null) return
    const key = `${line.currency}|${normalizeUnit(line.unit) ?? 'SIN UNIDAD'}`
    buckets.set(key, [...(buckets.get(key) ?? []), i])
  })
  const out: number[] = []
  for (const indexes of buckets.values()) {
    if (indexes.length < OUTLIER_MIN_N) continue
    const median = medianOf(indexes.map((i) => lines[i].unitPriceNoTax as number))
    for (const i of indexes) {
      const price = lines[i].unitPriceNoTax as number
      if (price < OUTLIER_LOW * median || price > OUTLIER_HIGH * median) out.push(i)
    }
  }
  return out.sort((a, b) => a - b)
}

/** The exact block without its outliers, and which ones were dropped. */
export function withoutOutliers(lines: readonly MarketLine[]): { kept: MarketLine[]; outliers: number[] } {
  const outliers = outlierIndexes(lines)
  const dropped = new Set(outliers)
  return { kept: lines.filter((_, i) => !dropped.has(i)), outliers }
}
