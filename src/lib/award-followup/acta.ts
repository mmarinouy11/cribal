import type { OpportunityStatus } from '@prisma/client'
import { formatClosingDayMonth, formatClosingTime } from '@/lib/dates'

// MKT3a: the opening record (acta de apertura) SICE publishes after the offer
// reception, in a fixed format — read deterministically, no AI:
//
//   Corte Electoral - Corte Electoral
//   09/12/26 12:00 PM
//   En el día de la fecha se procede a realizar la apertura de las ofertas de la Compra Directa
//   número 7044 de 2026, …
//   Presentaron ofertas:
//   ACTA DE APERTURA
//   Tipo Nro. Documento Nombre Proveedor
//   RUT 216526000014 BICLIMA SRL
//   …
//   Los oferentes podrán consultar las ofertas presentadas ingresando al siguiente enlace
//
// Pure.

export interface Offerer {
  /** Document number, digits only. */
  rut: string
  name: string
}

export interface OpeningRecord {
  /** Opening instant as Montevideo wall time (UTC fields = wall numbers), or null. */
  openedAt: Date | null
  offerers: Offerer[]
}

/** A RUT (or any document number) with only its digits; null when it has none. */
export function normalizeRut(value: string | null | undefined): string | null {
  const digits = (value ?? '').replace(/\D/g, '')
  return digits.length > 0 ? digits : null
}

// "09/12/26 12:00 PM" (two- or four-digit year; AM/PM optional → 24 h). pdf-parse
// joins the cells of a row without a space ("09/12/2612:00 PM"), so the year
// is two digits when a time follows right away, and the space is optional.
const OPENING_DATE =
  /(?<!\d)(\d{1,2})\/(\d{1,2})\/(\d{2}(?=\s*\d{1,2}:\d{2})|\d{4})\s*(\d{1,2}):(\d{2})(?:\s*([AaPp])\.?\s*[Mm]\.?)?/

/** The opening instant of the record's header, as Montevideo wall time. */
export function parseOpeningDate(text: string): Date | null {
  const m = OPENING_DATE.exec(text)
  if (!m) return null
  const day = Number(m[1])
  const month = Number(m[2])
  const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])
  let hour = Number(m[4])
  const minute = Number(m[5])
  const meridiem = m[6]?.toUpperCase()
  if (meridiem === 'P' && hour < 12) hour += 12
  if (meridiem === 'A' && hour === 12) hour = 0
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute))
  return date.getUTCDate() === day ? date : null
}

// One offerer: the document type, its number, the supplier's name up to the end
// of the line (or the next offerer / the closing sentence when the PDF text
// joined lines). SICE's PDF puts each cell in its own text item and pdf-parse
// joins a row's items WITHOUT a space — "RUT216526000014BICLIMA SRL" — so no
// space is required anywhere: a RUT is exactly 12 digits, a cédula 7–8 (with
// optional dots and check digit), and the name starts with a letter.
const DOC_TYPE = String.raw`(?:R\.?U\.?T\.?|(?<![A-Za-z])C\.?I\.?)`
const OFFERER = new RegExp(
  String.raw`${DOC_TYPE}\s*(\d{12}(?!\d)|\d{1,2}\.?\d{3}\.?\d{3}-?\d?(?!\d))\s*(?=[A-Za-zÁÉÍÓÚÑÜáéíóúñü])(.+?)(?=\s*${DOC_TYPE}\s*\d|\s*Los oferentes\b|\n|$)`,
  'g'
)

function cleanName(name: string): string {
  return name.replace(/\s+/g, ' ').trim()
}

/** Parse an opening record's text: its date and the offerers (deduplicated by document number). */
export function parseOpeningRecord(text: string): OpeningRecord {
  const start = text.search(/Tipo\s*Nro\.?\s*Documento/i)
  const body = start >= 0 ? text.slice(start) : text
  const offerers: Offerer[] = []
  const seen = new Set<string>()
  for (const m of body.matchAll(OFFERER)) {
    const rut = normalizeRut(m[1])
    const name = cleanName(m[2])
    if (!rut || !name || seen.has(rut)) continue
    seen.add(rut)
    offerers.push({ rut, name })
  }
  return { openedAt: parseOpeningDate(text), offerers }
}

/** "09/12 12:00" of a wall-time opening. */
export function openingLabel(openedAt: Date): string {
  return `${formatClosingDayMonth(openedAt)} ${formatClosingTime(openedAt)}`
}

/** Statuses an opening record moves to OFERTADA when the company is in it. */
export const PRE_BID_STATUSES: OpportunityStatus[] = ['NUEVA', 'PROCESANDO', 'PENDIENTE_RESPUESTA']

/** Whether the company (by RUT) is among the offerers. */
export function isOfferer(companyRut: string | null | undefined, offerers: readonly { rut: string }[]): boolean {
  const rut = normalizeRut(companyRut)
  return rut !== null && offerers.some((o) => o.rut === rut)
}

/** What an opening record does to one company's opportunity: move it to OFERTADA, or nothing. */
export function openingTransition(
  status: OpportunityStatus,
  companyRut: string | null | undefined,
  offerers: readonly { rut: string }[]
): 'OFERTADA' | null {
  return PRE_BID_STATUSES.includes(status) && isOfferer(companyRut, offerers) ? 'OFERTADA' : null
}

export type OpeningNotice =
  | { kind: 'not-in-acta'; text: string }
  | { kind: 'no-rut'; text: string; href: string }
  | { kind: 'confirmed-by-acta'; text: string }

/**
 * The ficha notice about the opening record, or null: the bid is missing from
 * the record, the company has no RUT to confirm it, or the status was set by
 * the record.
 */
export function openingNotice(input: {
  status: OpportunityStatus
  statusSource: string | null
  companyRut: string | null | undefined
  offerers: readonly { rut: string }[]
  openedAt: Date | null
}): OpeningNotice | null {
  if (input.offerers.length === 0) return null
  const when = input.openedAt ? ` (${openingLabel(input.openedAt)})` : ''
  const couldHaveBid = input.status === 'OFERTADA' || PRE_BID_STATUSES.includes(input.status)
  if (!normalizeRut(input.companyRut)) {
    return couldHaveBid
      ? { kind: 'no-rut', text: 'Cargá el RUT de la empresa para confirmar tu oferta automáticamente', href: '/perfil' }
      : null
  }
  const inActa = isOfferer(input.companyRut, input.offerers)
  if (input.status === 'OFERTADA' && !inActa) {
    return {
      kind: 'not-in-acta',
      text: `Tu empresa no figura entre los oferentes del acta de apertura${when}. Verificá que la oferta se haya cargado en el portal.`,
    }
  }
  if (input.status === 'OFERTADA' && input.statusSource === 'ACTA_APERTURA') {
    return { kind: 'confirmed-by-acta', text: `Marcada como ofertada por el acta de apertura${when}.` }
  }
  return null
}
