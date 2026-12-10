import { normalizeForQuote } from './verify'
import { truncateQuote } from './normalize'

// What each document of a call is, by its ARCE file name and, when the name
// misleads, by its content. Real prefixes: pliego_, pedido_, aclar_llamado_,
// acta_. Production, 1389707: "aclar_llamado_1389707_1.pdf" was the opening
// record ("En el día de la fecha se procede a realizar la apertura de las
// ofertas…"), not a clarification. Pure.

export const DOCUMENT_KINDS = ['PLIEGO', 'PEDIDO', 'ACLARACION', 'ACTA_APERTURA', 'ANEXO', 'OTRO'] as const
export type DocumentKind = (typeof DOCUMENT_KINDS)[number]

export const DOCUMENT_KIND_LABEL: Record<DocumentKind, string> = {
  PLIEGO: 'Pliego',
  PEDIDO: 'Pedido',
  ACLARACION: 'Aclaración',
  ACTA_APERTURA: 'Acta de apertura',
  ANEXO: 'Anexo',
  OTRO: 'Otro',
}

function kindByName(name: string): DocumentKind {
  const n = normalizeForQuote(name)
  if (/^acta|acta[_ -]?(de[_ -]?)?apertura/.test(n)) return 'ACTA_APERTURA'
  if (/^aclar|aclaraci/.test(n)) return 'ACLARACION'
  if (/^pedido/.test(n)) return 'PEDIDO'
  if (/^pliego|pliego/.test(n)) return 'PLIEGO'
  if (/anexo/.test(n)) return 'ANEXO'
  return 'OTRO'
}

const OPENING_RECORD = /se procede a (realizar )?la apertura de (las )?ofertas|acta de apertura( de ofertas)?\b|se (realiza|efectua|efectuo|realizo) (el acto de )?(la )?apertura/

/** Whether a text reads like an opening record (looked for at its start). */
export function looksLikeOpeningRecord(text: string): boolean {
  return OPENING_RECORD.test(normalizeForQuote(text.slice(0, 4000)))
}

/** The kind of a document: its name, corrected by its content for clarifications / annexes / others. */
export function documentKind(name: string, text: string | null = null): DocumentKind {
  const byName = kindByName(name)
  if (text === null) return byName
  if ((byName === 'ACLARACION' || byName === 'ANEXO' || byName === 'OTRO') && looksLikeOpeningRecord(text)) {
    return 'ACTA_APERTURA'
  }
  if (byName === 'OTRO' && /pliego de condiciones (particulares|generales)/.test(normalizeForQuote(text.slice(0, 4000)))) {
    return 'PLIEGO'
  }
  return byName
}

export interface OpeningHeld {
  /** Wall date "YYYY-MM-DD" (or with "THH:mm") of the opening, when the record states it. */
  date: string | null
  offersCount: number | null
  citation: { document: string; page: number | null; quote: string }
}

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'setiembre', 'octubre', 'noviembre', 'diciembre']
const COUNT_WORDS: Record<string, number> = { una: 1, un: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10 }
const pad = (n: number) => String(n).padStart(2, '0')

function firstDate(text: string): string | null {
  const t = normalizeForQuote(text)
  const numeric = /(?<!\d)(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?!\d)(?:[^\d]{0,30}?(\d{1,2})[:.](\d{2})(?!\d))?/.exec(t)
  const words = new RegExp(`(?<!\\d)(\\d{1,2}) de (${MONTHS.join('|')}|septiembre) de(?:l ano)? (\\d{4})`).exec(t)
  const fromNumeric = () => {
    if (!numeric) return null
    const year = numeric[3].length === 2 ? `20${numeric[3]}` : numeric[3]
    const date = `${year}-${pad(Number(numeric[2]))}-${pad(Number(numeric[1]))}`
    return numeric[4] ? `${date}T${pad(Number(numeric[4]))}:${numeric[5]}` : date
  }
  const fromWords = () => {
    if (!words) return null
    const month = words[2] === 'septiembre' ? 9 : MONTHS.indexOf(words[2]) + 1
    return `${words[3]}-${pad(month)}-${pad(Number(words[1]))}`
  }
  if (numeric && words) return numeric.index <= words.index ? fromNumeric() : fromWords()
  return fromNumeric() ?? fromWords()
}

function offersCount(text: string): number | null {
  const t = normalizeForQuote(text)
  const stated = /se (?:recibieron|presentaron|recibio|presento) (\d+|una|un|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez) (?:\(\d+\) )?ofertas?/.exec(t)
  if (stated) return /^\d+$/.test(stated[1]) ? Number(stated[1]) : COUNT_WORDS[stated[1]] ?? null
  // Otherwise the bidders listed with their RUT (12 digits), each counted once.
  const ruts = new Set(t.match(/(?<!\d)\d{12}(?!\d)/g) ?? [])
  return ruts.size > 0 ? ruts.size : null
}

/**
 * The opening already held, read from an opening record: its date, the number
 * of offers when stated (or of distinct bidder RUTs) and the sentence that
 * says so, literally (≤ 300 characters).
 */
export function openingFromRecord(doc: { name: string; text: string; pages: string[] | null }): OpeningHeld {
  const flat = doc.text.replace(/\s+/g, ' ')
  // The line that says the opening took place ("se procede a realizar la
  // apertura…" first, else any opening wording), literally, ≤ 300 characters.
  const lines = doc.text.split(/\n+/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean)
  const line =
    lines.find((l) => /se procede a (realizar )?la apertura/.test(normalizeForQuote(l))) ??
    lines.find((l) => OPENING_RECORD.test(normalizeForQuote(l))) ??
    lines[0] ??
    ''
  const quote = truncateQuote(line)
  const page = doc.pages
    ? doc.pages.findIndex((p) => normalizeForQuote(p).includes(normalizeForQuote(quote.slice(0, 60)))) + 1 || null
    : null
  return {
    date: firstDate(flat),
    offersCount: offersCount(flat),
    citation: { document: doc.name, page, quote },
  }
}
