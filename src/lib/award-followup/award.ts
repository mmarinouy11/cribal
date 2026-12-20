import type { OpportunityOutcome, OpportunityStatus } from '@prisma/client'
import type { AdjudicationDetail, AwardLine } from '@/lib/scraper/arce-parser'
import { isOfferer, normalizeRut } from './acta'
import type { AwardStatus } from './selection'

// MKT3a: an adjudication → who won each item, per company: won / lost /
// unconfirmed / not awarded, the price gap against the company's own quote,
// and the opportunity's automatic outcome. Pure.

/** One stored award line (tender_award_lines), plain values. */
export interface AwardLineRow {
  itemNumber: number
  articleCode: string | null
  supplierName: string
  supplierRut: string | null
  unitPriceNoTax: number | null
  currency: string | null
  quantity: string | null
  variation: string | null
  resolution: string | null
  awardedAt: Date | null
}

/**
 * The rows to store for an adjudication: one per item and supplier (the
 * table's natural key). When ARCE lists several lines for the same supplier
 * and item (sizes, sites, labour charges), the first priced article line is
 * kept. Prices only for article lines (a labour-charge amount is not a unit
 * price).
 */
export function awardLineRows(
  detail: Pick<AdjudicationDetail, 'lines' | 'purchaseDate'>,
  resolutionUrl: string | null
): AwardLineRow[] {
  const byKey = new Map<string, AwardLine>()
  for (const line of detail.lines) {
    const name = line.supplier.name.replace(/\s+/g, ' ').trim()
    if (!name) continue
    const key = `${line.itemNumber}|${name}`
    const kept = byKey.get(key)
    const better = !kept || (kept.kind !== 'article' && line.kind === 'article')
    if (better) byKey.set(key, { ...line, supplier: { ...line.supplier, name } })
  }
  return [...byKey.values()]
    .map((line) => ({
      itemNumber: line.itemNumber,
      articleCode: line.articleCode,
      supplierName: line.supplier.name,
      supplierRut: normalizeRut(line.supplier.rut),
      unitPriceNoTax: line.kind === 'article' ? line.unitPriceNoTax : null,
      currency: line.currency || null,
      quantity: line.quantity === null ? null : String(line.quantity),
      variation: line.variation,
      resolution: resolutionUrl,
      awardedAt: detail.purchaseDate,
    }))
    .sort((a, b) => a.itemNumber - b.itemNumber || a.supplierName.localeCompare(b.supplierName))
}

// Legal-form words dropped before comparing a razón social.
const LEGAL_FORMS = new Set([
  'SA', 'SRL', 'LTDA', 'SAS', 'SC', 'SOCIEDAD', 'ANONIMA', 'RESPONSABILIDAD', 'LIMITADA', 'DE', 'POR', 'ACCIONES',
  'SIMPLIFICADA', 'COLECTIVA', 'CIVIL', 'URUGUAY', 'DEL',
])

/** A razón social reduced to its distinctive words: accents, punctuation and legal forms removed. */
export function normalizeCompanyName(name: string | null | undefined): string {
  if (!name) return ''
  const words = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/\b([A-Z])\.(?=[A-Z]\.?)/g, '$1') // S.R.L. → SRL, S.A. → SA
    .replace(/[^A-Z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
  // "S A" written apart: join single letters back.
  const joined: string[] = []
  for (const w of words) {
    const last = joined[joined.length - 1]
    if (w.length === 1 && last !== undefined && /^[A-Z]+$/.test(last) && last.length <= 3 && joined.length > 1) {
      joined[joined.length - 1] = last + w
    } else joined.push(w)
  }
  return joined.filter((w) => !LEGAL_FORMS.has(w)).join(' ')
}

export type SupplierMatch = 'same' | 'maybe' | 'other'

/**
 * Whether an awarded supplier is the company: by RUT when the page gives one;
 * otherwise by razón social — identical distinctive words is "same" (high
 * confidence), one containing the other is "maybe" (unconfirmed).
 */
export function matchSupplier(
  supplier: { name: string; rut: string | null },
  company: { rut: string | null; legalName: string | null }
): SupplierMatch {
  const companyRut = normalizeRut(company.rut)
  const supplierRut = normalizeRut(supplier.rut)
  if (supplierRut && companyRut) return supplierRut === companyRut ? 'same' : 'other'
  const a = normalizeCompanyName(supplier.name)
  const b = normalizeCompanyName(company.legalName)
  if (!a || !b) return 'other'
  if (a === b) return 'same'
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  return short.length >= 4 && ` ${long} `.includes(` ${short} `) ? 'maybe' : 'other'
}

/**
 * GANADO / PERDIDO (awarded to others, offered by the company) / SIN_CONFIRMAR
 * (a similar name) / NO_ADJUDICADO; NO_OFERTADO: awarded to others and, by the
 * evidence, not offered by the company — never a loss; ADJUDICADO_A_OTRO:
 * awarded to others with no source saying which items the company offered on
 * (shown unqualified).
 */
export type ItemResultKind = 'GANADO' | 'PERDIDO' | 'SIN_CONFIRMAR' | 'NO_ADJUDICADO' | 'NO_OFERTADO' | 'ADJUDICADO_A_OTRO'

export interface ItemResult {
  itemNumber: number
  result: ItemResultKind
  /** The awarded suppliers of the item (the company's line first when it won). */
  winners: { name: string; rut: string | null; unitPriceNoTax: number | null; currency: string | null }[]
  ownPrice: number | null
  ownCurrency: string | null
  /** Own price vs the price it is compared with (the winner's, or the company's own awarded line), %. */
  diffPct: number | null
}

/** (own − awarded) / awarded, in %, rounded to one decimal; null across currencies or without both prices. */
export function priceGapPct(
  own: { price: number | null; currency: string | null },
  awarded: { price: number | null; currency: string | null }
): number | null {
  if (own.price === null || awarded.price === null || awarded.price <= 0) return null
  if (!own.currency || !awarded.currency || own.currency !== awarded.currency) return null
  return Math.round(((own.price - awarded.price) / awarded.price) * 1000) / 10
}

/**
 * Per item, what happened to the company: every awarded item, plus the items
 * it quoted or offered on and the other items known of the call (`callItems`,
 * e.g. from the uploaded offers report). An item awarded to others is PERDIDO
 * only when the company offered on it (`bidItems`, bid-evidence.ts),
 * NO_OFERTADO when the evidence says it did not, and ADJUDICADO_A_OTRO when no
 * source says (`bidItems` null). An item without award lines is NO_ADJUDICADO
 * (desierto or not awarded), or NO_OFERTADO when the company did not offer on it.
 */
export function itemResults(
  lines: readonly AwardLineRow[],
  company: { rut: string | null; legalName: string | null },
  quote: readonly { itemNumber: number; unitPrice: number | null; currency: string }[],
  bidItems: ReadonlySet<number> | null,
  callItems: readonly number[] = []
): ItemResult[] {
  const items = new Set<number>([
    ...lines.map((l) => l.itemNumber),
    ...quote.map((q) => q.itemNumber),
    ...(bidItems ?? []),
    ...callItems,
  ])
  const results: ItemResult[] = []
  for (const itemNumber of [...items].sort((a, b) => a - b)) {
    const itemLines = lines.filter((l) => l.itemNumber === itemNumber)
    const own = quote.find((q) => q.itemNumber === itemNumber)
    const matches = itemLines.map((l) => ({ line: l, match: matchSupplier({ name: l.supplierName, rut: l.supplierRut }, company) }))
    const result: ItemResultKind =
      itemLines.length === 0
        ? bidItems !== null && !bidItems.has(itemNumber)
          ? 'NO_OFERTADO'
          : 'NO_ADJUDICADO'
        : matches.some((m) => m.match === 'same')
          ? 'GANADO'
          : matches.some((m) => m.match === 'maybe')
            ? 'SIN_CONFIRMAR'
            : bidItems === null
              ? 'ADJUDICADO_A_OTRO'
              : bidItems.has(itemNumber)
                ? 'PERDIDO'
                : 'NO_OFERTADO'
    const ordered = [...matches].sort((a, b) => Number(b.match === 'same') - Number(a.match === 'same'))
    const compared = ordered.find((m) => m.line.unitPriceNoTax !== null)?.line ?? null
    results.push({
      itemNumber,
      result,
      winners: ordered.map(({ line }) => ({
        name: line.supplierName,
        rut: line.supplierRut,
        unitPriceNoTax: line.unitPriceNoTax,
        currency: line.currency,
      })),
      ownPrice: own?.unitPrice ?? null,
      ownCurrency: own?.currency ?? null,
      diffPct: compared
        ? priceGapPct(
            { price: own?.unitPrice ?? null, currency: own?.currency ?? null },
            { price: compared.unitPriceNoTax, currency: compared.currency }
          )
        : null,
    })
  }
  return results
}

const VOID_STATUSES: AwardStatus[] = ['DESIERTA', 'SIN_EFECTO', 'ANULADA', 'OFERTAS_RECHAZADAS']

/** Whether the company bid: its opportunity is OFERTADA, or its RUT is in the opening record. */
export function companyBid(
  status: OpportunityStatus,
  companyRut: string | null,
  offerers: readonly { rut: string }[]
): boolean {
  return status === 'OFERTADA' || isOfferer(companyRut, offerers)
}

/**
 * The automatic outcome, or null to leave the opportunity alone: only when the
 * company bid and the outcome was not set by hand. Any item won → GANADA; none
 * won and some lost → PERDIDA (also when items went to others and no source
 * says which ones it offered on: it bid and won nothing); the whole call void
 * (desierta, sin efecto, anulada, ofertas rechazadas) → DESIERTA. An
 * unconfirmed match (no RUT, a similar name) decides nothing, and neither do
 * items it did not offer on (NO_OFERTADO) or that were not awarded.
 */
export function automaticOutcome(input: {
  awardStatus: AwardStatus | null
  results: readonly ItemResult[]
  bid: boolean
  status: OpportunityStatus
  outcomeSource: string | null
}): OpportunityOutcome | null {
  if (!input.bid || input.outcomeSource === 'MANUAL' || input.status === 'DESESTIMADA') return null
  if (input.awardStatus && VOID_STATUSES.includes(input.awardStatus)) return 'DESIERTA'
  if (!input.awardStatus) return null
  if (input.results.some((r) => r.result === 'GANADO')) return 'GANADA'
  if (input.results.some((r) => r.result === 'SIN_CONFIRMAR')) return null
  if (input.results.some((r) => r.result === 'PERDIDO' || r.result === 'ADJUDICADO_A_OTRO')) return 'PERDIDA'
  return null
}
