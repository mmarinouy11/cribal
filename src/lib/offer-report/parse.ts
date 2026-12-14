import { columnLetters, mergeAnchor, readXlsx, XlsxReadError, type CellValue, type Sheet } from './xlsx'

// MKT3b: the "Reporte de comparación de ofertas" SICE lets an offerer export
// after the opening (.xlsx, sheet "ReporteComparacionOfertas"). One block per
// item, separated by empty rows:
//   A: "Item Nº 1    SOFTWARE DE SISTEMA OPERATIVO (Cód. Artículo: 2182)"
//   header row: C = "Llamado" (what was asked), D… = the offerers, cheapest
//   first; an offerer may span two merged columns (D:E, K:L).
//   then one row per label in A: Variación, Precio Unitario (without tax),
//   Moneda, Cantidad ("350.00 (UNIDAD)"), Impuesto, Precio Total (with tax),
//   characteristics (variable labels, ignored), Observación, Régimen de
//   preferencia, Fecha de Ingreso (Excel date).
// Pure (bytes in, offers out), no AI. Labels are matched without case or accents.

export const NOT_SICE_REPORT_MESSAGE = 'Este archivo no parece el reporte de comparación de ofertas de ARCE.'

/** The file is not the SICE offers report (shown to the user as is). */
export class OfferReportFormatError extends Error {
  constructor(message: string = NOT_SICE_REPORT_MESSAGE) {
    super(message)
    this.name = 'OfferReportFormatError'
  }
}

export interface ReportOffer {
  supplierName: string
  variation: string | null
  /** Unit price WITHOUT tax. */
  unitPriceNoTax: number | null
  /** As the report writes it ("PESOS URUGUAYOS"). */
  currency: string | null
  /** "350.00 (UNIDAD)". */
  quantity: string | null
  tax: string | null
  /** Total WITH tax (unit × quantity × tax). */
  totalWithTax: number | null
  observation: string | null
  preference: string | null
  /** Montevideo wall time in the UTC fields (dates.ts convention). */
  submittedAt: Date | null
  /** Position in the item by unit price within its currency (ties share it); null without price. */
  rankInItem: number | null
  /** The report's column ("D"), for messages. */
  column: string
}

export interface ReportItem {
  itemNumber: number
  articleCode: string | null
  title: string | null
  /** What the call asked ("Llamado" column). */
  requestedQuantity: string | null
  requestedCurrency: string | null
  offers: ReportOffer[]
}

export interface OfferReport {
  items: ReportItem[]
  offersCount: number
  /** Not errors: what the user should know (items in several currencies). */
  warnings: string[]
}

/** Lowercase, no accents, single spaces. */
export function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

const clean = (text: string) => text.replace(/\s+/g, ' ').trim()

type Field = 'variation' | 'unitPrice' | 'currency' | 'quantity' | 'tax' | 'total' | 'observation' | 'preference' | 'submittedAt'

const LABELS: Record<string, Field> = {
  variacion: 'variation',
  'precio unitario': 'unitPrice',
  moneda: 'currency',
  cantidad: 'quantity',
  impuesto: 'tax',
  'precio total': 'total',
  observacion: 'observation',
  observaciones: 'observation',
  'regimen de preferencia': 'preference',
  'fecha de ingreso': 'submittedAt',
}

const ITEM_TITLE = /^[íi]tem\s*n?\s*[º°o.]*\s*(\d+)\b\s*(.*)$/i
const ARTICLE_CODE = /\(\s*c[óo]d\.?\s*art[íi]culo\s*:?\s*([\w.-]+)\s*\)\s*$/i

/** "Item Nº 1    SOFTWARE … (Cód. Artículo: 2182)" → number, title, code. */
export function parseItemTitle(text: string): { itemNumber: number; title: string | null; articleCode: string | null } | null {
  const m = ITEM_TITLE.exec(clean(text))
  if (!m) return null
  const itemNumber = Number(m[1])
  if (!Number.isInteger(itemNumber) || itemNumber <= 0) return null
  const code = ARTICLE_CODE.exec(m[2])
  const title = clean(code ? m[2].slice(0, code.index) : m[2])
  return { itemNumber, title: title || null, articleCode: code ? code[1] : null }
}

/** A number as the report may write it: 6450, "6450.0000", "6.450,00", "$ 6.450". */
export function reportNumber(value: CellValue | undefined): number | null {
  if (value === undefined) return null
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  let t = value.replace(/[^\d.,-]/g, '')
  if (!t) return null
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.')
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '')
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

/** An Excel date serial (days since 1899-12-30) or "dd/mm/yyyy hh:mm[:ss]" → wall Date. */
export function reportDate(value: CellValue | undefined): Date | null {
  if (value === undefined) return null
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 1) return null
    const ms = Math.round(value * 86_400) * 1000
    return new Date(Date.UTC(1899, 11, 30) + ms)
  }
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(value.trim())
  if (!m) return null
  const d = new Date(Date.UTC(+m[3], +m[2] - 1, +m[1], m[4] ? +m[4] : 0, m[5] ? +m[5] : 0, m[6] ? +m[6] : 0))
  return Number.isNaN(d.getTime()) ? null : d
}

const text = (value: CellValue | undefined): string | null => {
  if (value === undefined) return null
  const t = clean(String(value))
  return t && !/^-+$/.test(t) ? t : null
}

/**
 * Positions by unit price without tax, ascending, within each currency; equal
 * prices share a position and the next one skips ("1, 1, 3"). Offers without
 * a price get none.
 */
export function rankOffers<T extends { unitPriceNoTax: number | null; currency: string | null }>(offers: readonly T[]): (number | null)[] {
  const out: (number | null)[] = offers.map(() => null)
  const byCurrency = new Map<string, number[]>()
  offers.forEach((o, i) => {
    if (o.unitPriceNoTax === null) return
    const key = fold(o.currency ?? '')
    byCurrency.set(key, [...(byCurrency.get(key) ?? []), i])
  })
  for (const indexes of byCurrency.values()) {
    const sorted = [...indexes].sort((a, b) => (offers[a].unitPriceNoTax as number) - (offers[b].unitPriceNoTax as number))
    sorted.forEach((index, position) => {
      const price = offers[index].unitPriceNoTax
      const prev = position > 0 ? sorted[position - 1] : null
      out[index] = prev !== null && offers[prev].unitPriceNoTax === price ? (out[prev] as number) : position + 1
    })
  }
  return out
}

function cellText(sheet: Sheet, row: number, col: number): string | null {
  const v = sheet.rows.get(row)?.get(col)
  return v === undefined ? null : clean(String(v))
}

/** The label of a row: the first text cell among the first two columns (A or the merged A:B). */
function rowLabel(sheet: Sheet, row: number): string | null {
  for (const col of [1, 2]) {
    const t = cellText(sheet, row, col)
    if (t) return t
  }
  return null
}

function parseBlock(sheet: Sheet, titleRow: number, endRow: number, title: NonNullable<ReturnType<typeof parseItemTitle>>): ReportItem | null {
  let headerRow: number | null = null
  let requestCol: number | null = null
  for (let r = titleRow + 1; r < endRow && headerRow === null; r++) {
    for (const [col, value] of sheet.rows.get(r) ?? []) {
      if (typeof value === 'string' && fold(value) === 'llamado') {
        headerRow = r
        requestCol = col
        break
      }
    }
  }
  if (headerRow === null || requestCol === null) return null

  // Offerer columns: the header cells after "Llamado", one per merged range (its anchor).
  const header = sheet.rows.get(headerRow) ?? new Map<number, CellValue>()
  const columns = [...header.entries()]
    .filter(([col, value]) => col > (requestCol as number) && text(value) !== null)
    .filter(([col]) => mergeAnchor(sheet, headerRow as number, col).col === col)
    .sort(([a], [b]) => a - b)
    .map(([col, value]) => ({ col, supplierName: text(value) as string }))

  const fields = new Map<Field, number>()
  for (let r = headerRow + 1; r < endRow; r++) {
    const label = rowLabel(sheet, r)
    const field = label ? LABELS[fold(label)] : undefined
    if (field && !fields.has(field)) fields.set(field, r)
  }
  if (!fields.has('unitPrice')) return null

  const at = (field: Field, col: number): CellValue | undefined => {
    const row = fields.get(field)
    return row === undefined ? undefined : sheet.rows.get(row)?.get(col)
  }
  const offers: ReportOffer[] = columns.map(({ col, supplierName }) => ({
    supplierName,
    variation: text(at('variation', col)),
    unitPriceNoTax: reportNumber(at('unitPrice', col)),
    currency: text(at('currency', col)),
    quantity: text(at('quantity', col)),
    tax: text(at('tax', col)),
    totalWithTax: reportNumber(at('total', col)),
    observation: text(at('observation', col)),
    preference: text(at('preference', col)),
    submittedAt: reportDate(at('submittedAt', col)),
    rankInItem: null,
    column: columnLetters(col),
  }))
  const ranks = rankOffers(offers)
  offers.forEach((o, i) => (o.rankInItem = ranks[i]))
  return {
    itemNumber: title.itemNumber,
    articleCode: title.articleCode,
    title: title.title,
    requestedQuantity: text(at('quantity', requestCol)),
    requestedCurrency: text(at('currency', requestCol)),
    offers,
  }
}

/** The offers report from one sheet. Throws OfferReportFormatError when the sheet is not one. */
export function parseOfferSheet(sheet: Sheet): OfferReport {
  const rowNumbers = [...sheet.rows.keys()].sort((a, b) => a - b)
  const titles = rowNumbers.flatMap((r) => {
    const label = rowLabel(sheet, r)
    const title = label ? parseItemTitle(label) : null
    return title ? [{ row: r, title }] : []
  })
  const items: ReportItem[] = []
  const warnings: string[] = []
  titles.forEach(({ row, title }, i) => {
    const end = i + 1 < titles.length ? titles[i + 1].row : (rowNumbers[rowNumbers.length - 1] ?? row) + 1
    const item = parseBlock(sheet, row, end, title)
    if (!item) return
    if (items.some((x) => x.itemNumber === item.itemNumber)) {
      warnings.push(`El ítem ${item.itemNumber} aparece más de una vez en el reporte: se tomó el primero.`)
      return
    }
    const currencies = new Set(item.offers.filter((o) => o.unitPriceNoTax !== null).map((o) => fold(o.currency ?? '')))
    if (currencies.size > 1) {
      warnings.push(`El ítem ${item.itemNumber} tiene ofertas en distintas monedas: el puesto se calcula dentro de cada moneda.`)
    }
    items.push(item)
  })
  const offersCount = items.reduce((n, i) => n + i.offers.length, 0)
  if (items.length === 0 || offersCount === 0) throw new OfferReportFormatError()
  return { items, offersCount, warnings }
}

/**
 * Read an uploaded file: the sheet "ReporteComparacionOfertas" (or the first
 * one that parses). Throws OfferReportFormatError for anything else.
 */
export function parseOfferReport(buffer: Buffer): OfferReport {
  let sheets: Sheet[]
  try {
    sheets = readXlsx(buffer)
  } catch (error) {
    if (error instanceof XlsxReadError) throw new OfferReportFormatError()
    throw error
  }
  const ordered = [...sheets].sort((a, b) => Number(fold(b.name) === 'reportecomparacionofertas') - Number(fold(a.name) === 'reportecomparacionofertas'))
  for (const sheet of ordered) {
    try {
      return parseOfferSheet(sheet)
    } catch (error) {
      if (!(error instanceof OfferReportFormatError)) throw error
    }
  }
  throw new OfferReportFormatError()
}

/**
 * What to tell the user about the report against the call's items (never an
 * error): items the call does not have, or with another article code.
 */
export function reportItemWarnings(
  items: readonly Pick<ReportItem, 'itemNumber' | 'articleCode'>[],
  callItems: readonly { itemNumber: number; articleCode: string | null }[]
): string[] {
  if (callItems.length === 0) return []
  const byNumber = new Map(callItems.map((i) => [i.itemNumber, i]))
  const missing = items.filter((i) => !byNumber.has(i.itemNumber)).map((i) => i.itemNumber)
  const out: string[] = []
  if (missing.length > 0) {
    out.push(
      missing.length === 1
        ? `El ítem ${missing[0]} del reporte no está en este llamado: revisá que sea el reporte de esta compra.`
        : `Los ítems ${missing.join(', ')} del reporte no están en este llamado: revisá que sea el reporte de esta compra.`
    )
  }
  for (const i of items) {
    const call = byNumber.get(i.itemNumber)
    if (call && i.articleCode && call.articleCode && i.articleCode !== call.articleCode) {
      out.push(`El ítem ${i.itemNumber} del reporte es el artículo ${i.articleCode} y en el llamado es el ${call.articleCode}.`)
    }
  }
  return out
}
