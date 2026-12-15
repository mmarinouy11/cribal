import he from 'he'
import { prisma } from '@/lib/db/prisma'
import { extractDocumentText } from '@/lib/pliego/document-text'
import { arceFetch } from '@/lib/scraper/arce-http'
import { delay } from '@/lib/scraper/fetch-arce'
import { documentKind, type DocumentKind } from '@/lib/tender-conditions/document-kind'
import { extractDocumentLinks, type TenderDocument } from '@/lib/tender-conditions/documents'
import { networkErrorText } from '@/lib/tender-conditions/generate'
import { parseOpeningRecord, type OpeningRecord } from './acta'

// MKT3a: where a call's opening record is. ARCE does not list it under
// "Archivo adjunto" (that holds the pedido) but in the "Aclaraciones:"
// section, as an entry dated at the opening whose text is "Acta de Apertura"
// and whose download link is /Aclaraciones/aclar_llamado_<id>_<n>.pdf. Order:
// 1) that entry, 2) the document COND already classified ACTA_APERTURA,
// 3) a file named acta_*, 4) any other clarification / unnamed file, newest
// first (at most three of these), recognised by content.

const ARCE_BASE = 'https://www.comprasestatales.gub.uy'
const USER_AGENT = 'Mozilla/5.0 (compatible; Cribal/1.0)'
const DOCUMENT_PACE_MS = 500
// Downloads by content only (no entry / COND / name says it is the record).
export const MAX_BLIND_CANDIDATES = 3

/** One entry of the call page's "Aclaraciones:" section. */
export interface AclaracionEntry {
  /** "09/12/2026 12:01" as the page shows it, or null. */
  date: string | null
  text: string
  url: string | null
}

/** Every HTML entity (&sol;, &amp;, &oacute;, &#39;…); non-breaking spaces read as plain spaces. */
export const decode = (t: string) => he.decode(t).replace(/\u00a0/g, ' ')

const absolute = (href: string) => (/^https?:\/\//i.test(href) ? href : `${ARCE_BASE}${href.startsWith('/') ? '' : '/'}${href}`)

/** Lowercase, no accents, single spaces. */
export function foldText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/** Whether an Aclaraciones entry is the opening record ("Acta de Apertura", any case / accents). */
export function isActaEntry(entry: Pick<AclaracionEntry, 'text'>): boolean {
  return /\bacta de apertura\b/.test(foldText(entry.text))
}

const LINK = '\u0001'
// "Aclaraciones:" as a section heading (not the "Aclaración" column of the
// "Historial de cambios" modal, which repeats the same rows).
const SECTION_START = />\s*Aclaraciones\s*:?\s*</i
// What follows the section on the page when it is not a table.
const NEXT_SECTION =
  />\s*(?:Archivos?\s+adjuntos?|Pr[óo]rrogas?|Comunicaci[óo]n(?:es)?|Modificaciones|Anexos?|Ofertas|Resoluci[óo]n(?:es)?|Adjudicaci[óo]n(?:es)?|Llamados?\s+relacionados?|Apertura\s+electr[óo]nica|Ver\s+todos\s+los\s+cambios|Informaci(?:ó|&oacute;)n\s+de\s+contacto|[ÍI]tems\s+del\s+llamado)\s*:?\s*</i
const SECTION_CAP = 8_000
const ENTRY_DATE = /(\d{1,2}\/\d{1,2}\/\d{4})\s*(?:-\s*)?(\d{1,2}:\d{2})?\s*(?:hs\.?)?/g

/** The text of some HTML, each link replaced by a marker carrying its href, entities decoded. */
function textWithLinks(html: string): string {
  return decode(
    html
      .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<caption\b[\s\S]*?<\/caption>|<thead\b[\s\S]*?<\/thead>|<span\b[^>]*\bsr-only\b[^>]*>[\s\S]*?<\/span>/gi, ' ')
      .replace(/<a\b[^>]*\bhref="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, inner: string) => ` ${LINK}${href}${LINK} ${inner} `)
      .replace(/<(?:br|\/p|\/div|\/li|\/tr|\/h\d)[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  )
}

function entryOf(date: string | null, chunk: string): AclaracionEntry {
  const href = new RegExp(`${LINK}([^${LINK}]+)${LINK}`).exec(chunk)?.[1] ?? null
  const text = chunk
    .replace(new RegExp(`${LINK}[^${LINK}]*${LINK}`, 'g'), ' ')
    .replace(/\(\s*\.?\w{2,4}\s+[\d.,]+\s*[KMG]?b\s*\)/gi, ' ') // "(.pdf 45 Kb)"
    .replace(/\bDescargar\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  // The marker carries the raw href: textWithLinks already decoded it.
  return { date, text, url: href ? absolute(href) : null }
}

/** One table row: its first date is the entry's, the rest is text (a date inside the text stays). */
function rowEntry(rowHtml: string): AclaracionEntry | null {
  const text = textWithLinks(rowHtml)
  const m = new RegExp(ENTRY_DATE.source).exec(text)
  const entry = m
    ? entryOf(m[2] ? `${m[1]} ${m[2]}` : m[1], text.slice(0, m.index) + text.slice(m.index + m[0].length))
    : entryOf(null, text)
  return entry.text || entry.url ? entry : null
}

/**
 * The entries of the "Aclaraciones:" section (date, text, download link),
 * newest first as the page lists them. ARCE renders the section as a table
 * (one row per entry: "<strong>dd/mm/yyyy hh:mmhs</strong><br/>text", then a
 * cell with the file link, if any); other markups are split at each date.
 * Without that heading, every link to /Aclaraciones/ is an entry, with the
 * text right before it. Pure.
 */
export function parseAclaraciones(html: string | null | undefined): AclaracionEntry[] {
  if (!html) return []
  const start = SECTION_START.exec(html)
  if (start) {
    const after = html.slice(start.index + start[0].length - 1)
    const end = NEXT_SECTION.exec(after.slice(1))
    const bound = Math.min(end ? end.index + 1 : after.length, SECTION_CAP)
    const table = /<table\b/i.exec(after)
    if (table && table.index < bound) {
      const close = after.indexOf('</table', table.index)
      const body = after.slice(table.index, close < 0 ? bound : close)
      return [...body.matchAll(/<tr\b[^>]*>([\s\S]*?)(?=<\/tr>|<tr\b|$)/gi)]
        .filter((r) => !/<th\b/i.test(r[1]))
        .flatMap((r) => rowEntry(r[1]) ?? [])
    }
    const section = textWithLinks(after.slice(0, bound + 1))
    const dates = [...section.matchAll(ENTRY_DATE)]
    if (dates.length === 0) {
      const lone = entryOf(null, section)
      return lone.text || lone.url ? [lone] : []
    }
    return dates
      .map((m, i) => {
        const chunk = section.slice(m.index + m[0].length, i + 1 < dates.length ? dates[i + 1].index : section.length)
        return entryOf(m[2] ? `${m[1]} ${m[2]}` : m[1], chunk)
      })
      .filter((e) => e.text || e.url)
  }
  const entries: AclaracionEntry[] = []
  const seen = new Set<string>()
  for (const m of html.matchAll(/<a\b[^>]*\bhref="([^"]*\/Aclaraciones\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    if (seen.has(m[1])) continue
    seen.add(m[1])
    const before = textWithLinks(html.slice(Math.max(0, (m.index ?? 0) - 400), m.index)).split('\n').filter((l) => l.trim()).slice(-2).join(' ')
    const date = /(\d{1,2}\/\d{1,2}\/\d{4})\s*(\d{1,2}:\d{2})?/.exec(before)
    entries.push(entryOf(date ? [date[1], date[2]].filter(Boolean).join(' ') : null, `${before} ${LINK}${m[1]}${LINK} ${m[2]}`))
  }
  return entries
}

/** The page's "Apertura electrónica" button: where it leads (null when it is only a label) and its note. */
export interface ElectronicOpening {
  url: string | null
  note: string | null
}

/**
 * "Apertura electrónica": on ARCE it is a <button> that opens a popover
 * ("Este procedimiento sólo admite ofertas en línea. La apertura de ofertas se
 * realizará en forma electrónica."), not a link; the offers are only behind
 * "Ingresar" (/sice/login/<id>). A link with that label is still followed.
 * null when the page has no such button. Pure.
 */
export function electronicOpening(html: string | null | undefined): ElectronicOpening | null {
  if (!html) return null
  for (const m of html.matchAll(/<(a|button)\b([^>]*)>([\s\S]*?)<\/\1>/gi)) {
    if (!/apertura\s+electr/i.test(decode(m[3].replace(/<[^>]+>/g, ' ')))) continue
    const href = /\bhref="([^"#][^"]*)"/i.exec(m[2])?.[1] ?? null
    const note = /\bdata-content="([^"]*)"/i.exec(m[2])?.[1] ?? null
    return { url: href ? absolute(decode(href)) : null, note: note ? decode(note).replace(/\s+/g, ' ').trim() : null }
  }
  return null
}

export type CandidateVia = 'ACLARACION' | 'COND' | 'NOMBRE' | 'CONTENIDO'

/** A document that may be the opening record, and why it is considered. */
export interface ActaCandidate {
  name: string
  url: string
  via: CandidateVia
  entry: AclaracionEntry | null
  condKind: DocumentKind | null
}

const fileName = (url: string) => {
  const last = url.split(/[?#]/)[0].split('/').pop() ?? url
  try {
    return decodeURIComponent(last)
  } catch {
    return last
  }
}

/**
 * The candidates, most certain first: the Aclaraciones entry "Acta de
 * Apertura", COND's ACTA_APERTURA document, a file named acta_*, then other
 * clarification / unnamed files newest first (the last ones capped at
 * MAX_BLIND_CANDIDATES). Never the pliego, the pedido or an annex as a blind
 * candidate. Pure.
 */
export function actaCandidates(input: {
  links: readonly TenderDocument[]
  aclaraciones: readonly AclaracionEntry[]
  condDocs: readonly { name: string; url: string; kind?: DocumentKind }[]
}): ActaCandidate[] {
  const condKind = (url: string) => input.condDocs.find((d) => d.url === url)?.kind ?? null
  const entryOfUrl = (url: string) => input.aclaraciones.find((e) => e.url === url) ?? null
  const out: ActaCandidate[] = []
  const seen = new Set<string>()
  const add = (url: string, via: CandidateVia) => {
    if (seen.has(url)) return
    seen.add(url)
    out.push({ name: fileName(url), url, via, entry: entryOfUrl(url), condKind: condKind(url) })
  }
  for (const e of input.aclaraciones) if (e.url && isActaEntry(e)) add(e.url, 'ACLARACION')
  for (const d of input.condDocs) if (d.kind === 'ACTA_APERTURA') add(d.url, 'COND')
  const all = [...input.links, ...input.aclaraciones.flatMap((e) => (e.url ? [{ name: fileName(e.url), url: e.url }] : []))]
  for (const d of all) if (documentKind(d.name) === 'ACTA_APERTURA') add(d.url, 'NOMBRE')
  const blind = all
    .filter((d) => !/\/Pliegos\//i.test(d.url) && ['ACLARACION', 'OTRO'].includes(documentKind(d.name)))
    .filter((d) => !seen.has(d.url))
    .reverse()
    .slice(0, MAX_BLIND_CANDIDATES)
  for (const d of blind) add(d.url, 'CONTENIDO')
  return out
}

/** The documents COND stored for the call (with their kind), if any. */
export async function condDocuments(tenderId: string): Promise<{ name: string; url: string; kind?: DocumentKind }[]> {
  const row = await prisma.tenderConditions.findUnique({ where: { globalTenderId: tenderId }, select: { data: true } })
  const docs = (row?.data as { documents?: unknown } | null)?.documents
  if (!Array.isArray(docs)) return []
  return docs.flatMap((d) => {
    if (!d || typeof d !== 'object') return []
    const { name, url, kind } = d as { name?: unknown; url?: unknown; kind?: unknown }
    if (typeof name !== 'string' || typeof url !== 'string') return []
    return [{ name, url, ...(typeof kind === 'string' ? { kind: kind as DocumentKind } : {}) }]
  })
}

/** One candidate's download, as --debug reports it. */
export interface CandidateRead {
  candidate: ActaCandidate
  bytes: number | null
  contentKind: DocumentKind | null
  offerers: number
  taken: boolean
  reason: string
  /** Network / HTTP failure (the call is retried next run). */
  error: string | null
}

/** "09/12/2026 12:01" → wall Date (UTC fields = Montevideo wall numbers). */
export function entryDate(date: string | null): Date | null {
  const m = date ? /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?$/.exec(date) : null
  return m ? new Date(Date.UTC(+m[3], +m[2] - 1, +m[1], m[4] ? +m[4] : 0, m[5] ? +m[5] : 0)) : null
}

/**
 * Decide on one downloaded candidate (pure): taken when its text yields
 * offerers and either the page / COND / its name says it is the record or its
 * content reads as one.
 */
export function judgeCandidate(
  candidate: ActaCandidate,
  text: string | null,
  name: string
): { taken: boolean; reason: string; record: OpeningRecord | null; contentKind: DocumentKind | null } {
  if (text === null) return { taken: false, reason: 'sin texto legible', record: null, contentKind: null }
  const contentKind = documentKind(name, text)
  const trusted = candidate.via !== 'CONTENIDO'
  if (!trusted && contentKind !== 'ACTA_APERTURA') {
    return { taken: false, reason: `el contenido no es un acta de apertura (${contentKind})`, record: null, contentKind }
  }
  const record = parseOpeningRecord(text)
  if (record.offerers.length === 0) {
    return { taken: false, reason: 'es el acta pero no tiene oferentes reconocibles en el texto', record, contentKind }
  }
  const why = { ACLARACION: 'entrada "Acta de Apertura" de Aclaraciones', COND: 'COND la clasificó ACTA_APERTURA', NOMBRE: 'nombre acta_*', CONTENIDO: 'el contenido es un acta de apertura' }[candidate.via]
  return { taken: true, reason: `${why}; ${record.offerers.length} oferentes`, record, contentKind }
}

async function download(url: string): Promise<{ buffer: Buffer | null; error: string | null }> {
  try {
    await delay(DOCUMENT_PACE_MS)
    const response = await arceFetch(url, { headers: { 'User-Agent': USER_AGENT }, cache: 'no-store' })
    if (!response.ok) return { buffer: null, error: `HTTP ${response.status}` }
    return { buffer: Buffer.from(await response.arrayBuffer()), error: null }
  } catch (error) {
    return { buffer: null, error: networkErrorText(error) }
  }
}

export interface OpeningSearch {
  found: { record: OpeningRecord; documentName: string; url: string } | null
  aclaraciones: AclaracionEntry[]
  links: TenderDocument[]
  candidates: ActaCandidate[]
  reads: CandidateRead[]
  /** A candidate could not be downloaded and nothing was found: retry next run. */
  readError: string | null
}

/** Find the opening record of a call from its page (downloads candidates in order until one is taken). */
export async function findOpeningRecord(tenderId: string, html: string): Promise<OpeningSearch> {
  const aclaraciones = parseAclaraciones(html)
  const links = extractDocumentLinks(html)
  const candidates = actaCandidates({ links, aclaraciones, condDocs: await condDocuments(tenderId) })
  const reads: CandidateRead[] = []
  let readError: string | null = null
  for (const candidate of candidates) {
    const { buffer, error } = await download(candidate.url)
    if (!buffer) {
      readError = readError ?? `${candidate.name}: ${error}`
      reads.push({ candidate, bytes: null, contentKind: null, offerers: 0, taken: false, reason: 'no se pudo descargar', error })
      continue
    }
    let text: string | null = null
    try {
      text = (await extractDocumentText(buffer, candidate.url)).text
    } catch {
      text = null
    }
    const verdict = judgeCandidate(candidate, text, candidate.name)
    reads.push({
      candidate,
      bytes: buffer.length,
      contentKind: verdict.contentKind,
      offerers: verdict.record?.offerers.length ?? 0,
      taken: verdict.taken,
      reason: verdict.reason,
      error: null,
    })
    if (verdict.taken && verdict.record) {
      const record = { ...verdict.record, openedAt: verdict.record.openedAt ?? entryDate(candidate.entry?.date ?? null) }
      return { found: { record, documentName: candidate.name, url: candidate.url }, aclaraciones, links, candidates, reads, readError: null }
    }
  }
  return { found: null, aclaraciones, links, candidates, reads, readError }
}
