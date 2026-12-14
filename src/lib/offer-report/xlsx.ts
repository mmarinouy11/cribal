import AdmZip from 'adm-zip'
import he from 'he'

// A minimal .xlsx reader for the SICE offers report (MKT3b). An .xlsx is a zip
// of XML parts; adm-zip is already a dependency (used for .docx / .odt / .zip
// pliegos), so reading the one worksheet we need takes no new library: the
// cell values (inline strings, shared strings, numbers) and the merged ranges.
// Formulas, styles and number formats are not needed (dates come as Excel
// serial numbers and are converted by the caller). Pure: bytes in, cells out.

export type CellValue = string | number

/** One worksheet: its non-empty cells by row and column (1-based) and its merged ranges. */
export interface Sheet {
  name: string
  /** row → column → value (empty cells are absent). */
  rows: Map<number, Map<number, CellValue>>
  merges: CellRange[]
}

export interface CellRange {
  fromRow: number
  fromCol: number
  toRow: number
  toCol: number
}

/** The file cannot be read as a spreadsheet (not a zip, no worksheet, too large once uncompressed). */
export class XlsxReadError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'XlsxReadError'
  }
}

// A 5 MB upload can hide a zip bomb: refuse parts that inflate past this.
const MAX_PART_BYTES = 40 * 1024 * 1024

/** "AB" → 28. */
export function columnNumber(letters: string): number {
  let n = 0
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n
}

/** 28 → "AB". */
export function columnLetters(n: number): string {
  let out = ''
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) out = String.fromCharCode(65 + ((x - 1) % 26)) + out
  return out
}

function cellRef(ref: string): { row: number; col: number } | null {
  const m = /^([A-Z]{1,3})(\d+)$/i.exec(ref.trim())
  return m ? { row: Number(m[2]), col: columnNumber(m[1]) } : null
}

const xmlText = (s: string) => he.decode(s, { isAttributeValue: false })

/** The text of every <t> inside a fragment (rich-text runs joined). */
function runsText(xml: string): string {
  return [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => xmlText(m[1])).join('')
}

function readPart(zip: AdmZip, name: string): string | null {
  const entry = zip.getEntry(name)
  if (!entry || entry.isDirectory) return null
  if (entry.header.size > MAX_PART_BYTES) throw new XlsxReadError(`${name}: demasiado grande`)
  return entry.getData().toString('utf8')
}

/** The workbook's sheets in order: name and part path (from workbook.xml and its relationships). */
function sheetParts(zip: AdmZip): { name: string; path: string }[] {
  const workbook = readPart(zip, 'xl/workbook.xml')
  if (!workbook) return []
  const rels = readPart(zip, 'xl/_rels/workbook.xml.rels') ?? ''
  const target = new Map<string, string>()
  for (const m of rels.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
    const id = /\bId="([^"]+)"/.exec(m[1])?.[1]
    const t = /\bTarget="([^"]+)"/.exec(m[1])?.[1]
    if (id && t) target.set(id, t.startsWith('/') ? t.slice(1) : `xl/${t.replace(/^\.\//, '')}`)
  }
  return [...workbook.matchAll(/<sheet\b([^>]*)\/?>/g)].flatMap((m) => {
    const name = /\bname="([^"]*)"/.exec(m[1])?.[1]
    const rid = /\br:id="([^"]+)"/.exec(m[1])?.[1]
    const path = rid ? target.get(rid) : undefined
    return name !== undefined && path ? [{ name: xmlText(name), path }] : []
  })
}

function sharedStrings(zip: AdmZip): string[] {
  const xml = readPart(zip, 'xl/sharedStrings.xml')
  if (!xml) return []
  return [...xml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => runsText(m[1]))
}

function parseSheetXml(name: string, xml: string, shared: readonly string[]): Sheet {
  const rows = new Map<number, Map<number, CellValue>>()
  for (const c of xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const attrs = c[1]
    const body = c[2] ?? ''
    const ref = cellRef(/\br="([^"]+)"/.exec(attrs)?.[1] ?? '')
    if (!ref) continue
    const type = /\bt="([^"]+)"/.exec(attrs)?.[1] ?? 'n'
    const raw = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1]
    let value: CellValue | null = null
    if (type === 'inlineStr') value = runsText(body)
    else if (type === 's') value = raw === undefined ? null : (shared[Number(raw)] ?? null)
    else if (type === 'str' || type === 'e') value = raw === undefined ? null : xmlText(raw)
    else if (type === 'b') value = raw === '1' ? 'TRUE' : 'FALSE'
    else if (raw !== undefined && raw.trim() !== '') {
      const n = Number(raw)
      value = Number.isFinite(n) ? n : xmlText(raw)
    }
    if (value === null || (typeof value === 'string' && value.trim() === '')) continue
    let row = rows.get(ref.row)
    if (!row) rows.set(ref.row, (row = new Map()))
    row.set(ref.col, value)
  }
  const merges = [...xml.matchAll(/<mergeCell\b[^>]*\bref="([A-Z]+\d+):([A-Z]+\d+)"/gi)].flatMap((m) => {
    const a = cellRef(m[1])
    const b = cellRef(m[2])
    return a && b ? [{ fromRow: a.row, fromCol: a.col, toRow: b.row, toCol: b.col }] : []
  })
  return { name, rows, merges }
}

/** Every worksheet of an .xlsx file. Throws XlsxReadError when it is not one. */
export function readXlsx(buffer: Buffer): Sheet[] {
  let zip: AdmZip
  try {
    zip = new AdmZip(buffer)
  } catch {
    throw new XlsxReadError('no es un archivo .xlsx')
  }
  let parts: { name: string; path: string }[]
  try {
    parts = sheetParts(zip)
  } catch (error) {
    if (error instanceof XlsxReadError) throw error
    throw new XlsxReadError('no es un archivo .xlsx')
  }
  if (parts.length === 0) throw new XlsxReadError('el archivo no tiene hojas')
  const shared = sharedStrings(zip)
  return parts.flatMap((p) => {
    const xml = readPart(zip, p.path)
    return xml === null ? [] : [parseSheetXml(p.name, xml, shared)]
  })
}

/** The anchor (top-left cell) of the merged range a cell belongs to, or the cell itself. */
export function mergeAnchor(sheet: Sheet, row: number, col: number): { row: number; col: number } {
  const range = sheet.merges.find((m) => row >= m.fromRow && row <= m.toRow && col >= m.fromCol && col <= m.toCol)
  return range ? { row: range.fromRow, col: range.fromCol } : { row, col }
}
