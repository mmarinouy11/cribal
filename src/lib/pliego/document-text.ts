import AdmZip from 'adm-zip'

// Text extraction from the document formats ARCE pliegos come in: PDF, Word
// (.docx, legacy .doc best effort), OpenDocument (.odt), RTF, and ZIP archives
// containing any of them. Pure (no network): extractor.ts fetches and logs.
// A .docx/.odt is itself a ZIP, so it is recognised by its content (and name)
// BEFORE the archive branch — otherwise it reads as "a ZIP without a PDF".

/** Same cap for every format (the chat and the conditions analysis trim further). */
export const MAX_PLIEGO_CHARS = 80_000

/** Entries bigger than this inside an archive are skipped (zip-bomb guard). */
const MAX_ENTRY_BYTES = 50 * 1024 * 1024
/** Archives inside archives: at most this deep. */
const MAX_ZIP_DEPTH = 2

export type PliegoFormat = 'pdf' | 'docx' | 'doc' | 'odt' | 'rtf'

export type DocumentText =
  | { text: string; format: PliegoFormat }
  | {
      text: null
      /**
       * legacy-doc: a Word 97-2003 file we could not read (shown in the pliego tab);
       * empty: a known format without text; unsupported: anything else;
       * zip-empty: an archive with no readable document inside.
       */
      reason: 'legacy-doc' | 'empty' | 'unsupported' | 'zip-empty'
    }

function cap(text: string): string {
  return text.length > MAX_PLIEGO_CHARS ? text.slice(0, MAX_PLIEGO_CHARS) : text
}

function looksLikeZip(buffer: Buffer): boolean {
  // ZIP local file header magic: "PK\x03\x04".
  return buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04
}

function looksLikePdf(buffer: Buffer): boolean {
  return buffer.length >= 5 && buffer.toString('latin1', 0, 5) === '%PDF-'
}

/** OLE2 compound file (Word 97-2003 .doc, also old .xls/.ppt). */
function looksLikeCfb(buffer: Buffer): boolean {
  const magic = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]
  return buffer.length >= 8 && magic.every((byte, i) => buffer[i] === byte)
}

function looksLikeRtf(buffer: Buffer): boolean {
  return buffer.length >= 5 && buffer.toString('latin1', 0, 5) === '{\\rtf'
}

/** Lower-case extension of a file name or URL ("" when none). */
export function extensionOf(name: string): string {
  const path = name.split(/[?#]/)[0]
  const m = /\.([a-z0-9]{1,5})$/i.exec(path)
  return m ? m[1].toLowerCase() : ''
}

/** A pliego URL pointing to a legacy Word file (.doc). */
export function isLegacyWordUrl(url: string | null | undefined): boolean {
  return Boolean(url) && extensionOf(url ?? '') === 'doc'
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

function tidy(text: string): string {
  return text
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Plain text of a WordprocessingML part (word/document.xml). */
export function wordXmlToText(xml: string): string {
  const text = xml
    // Field codes and deleted (tracked) text are not content.
    .replace(/<w:instrText\b[^>]*>[\s\S]*?<\/w:instrText>/g, '')
    .replace(/<w:delText\b[^>]*>[\s\S]*?<\/w:delText>/g, '')
    .replace(/<w:tab\b[^>]*\/>/g, '\t')
    .replace(/<w:(?:br|cr)\b[^>]*\/>/g, '\n')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<\/w:tc>/g, '\t')
    .replace(/<[^>]+>/g, '')
  return tidy(decodeXmlEntities(text))
}

/** Plain text of an OpenDocument content.xml. */
export function odtXmlToText(xml: string): string {
  const text = xml
    .replace(/<text:tab\b[^>]*\/>/g, '\t')
    .replace(/<text:line-break\b[^>]*\/>/g, '\n')
    .replace(/<text:s\b[^>]*\/>/g, ' ')
    .replace(/<\/text:(?:p|h)>/g, '\n')
    .replace(/<[^>]+>/g, '')
  return tidy(decodeXmlEntities(text))
}

/** Best-effort plain text of an RTF document. */
export function rtfToText(rtf: string): string {
  const text = rtf
    // Destinations that are not body text: {\*\...}, font/color/style tables, info.
    .replace(/\{\\\*[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g, '')
    .replace(/\{\\(?:fonttbl|colortbl|stylesheet|info)[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g, '')
    .replace(/\\'([0-9a-f]{2})/gi, (_, hex: string) => Buffer.from([parseInt(hex, 16)]).toString('latin1'))
    .replace(/\\u(-?\d+)\??/g, (_, n: string) => String.fromCharCode((Number(n) + 65536) % 65536))
    .replace(/\\(?:par|line)\b ?/g, '\n')
    .replace(/\\tab\b ?/g, '\t')
    .replace(/\\[a-z]+-?\d* ?/gi, '')
    .replace(/\\([{}\\])/g, '$1')
    .replace(/[{}]/g, '')
  return tidy(text)
}

const READABLE = /[\t\r\n\x20-\x7e\xa0-\xff–—‘’“”•]/

/**
 * Best-effort text of a Word 97-2003 (.doc) file: Word keeps the body as runs
 * of UTF-16LE or 8-bit text inside the compound file. We keep long readable
 * runs only; when too little survives, the file is reported as unreadable.
 */
export function legacyDocToText(buffer: Buffer): string | null {
  const MIN_RUN = 40
  const MIN_TOTAL = 200
  const runs = (chars: string): string[] => {
    const out: string[] = []
    let current = ''
    for (const ch of chars) {
      if (READABLE.test(ch)) current += ch
      else {
        if (current.trim().length >= MIN_RUN && /[a-záéíóúñ]{3,}\s+[a-záéíóúñ]{3,}/i.test(current)) out.push(current)
        current = ''
      }
    }
    if (current.trim().length >= MIN_RUN && /[a-záéíóúñ]{3,}\s+[a-záéíóúñ]{3,}/i.test(current)) out.push(current)
    return out
  }
  const even = buffer.length - (buffer.length % 2)
  const utf16 = runs(buffer.subarray(0, even).toString('utf16le'))
  const latin = runs(buffer.toString('latin1'))
  const best = utf16.join('\n').length >= latin.join('\n').length ? utf16 : latin
  const text = tidy(best.join('\n').replace(/\r/g, '\n'))
  return text.length >= MIN_TOTAL ? text : null
}

/**
 * pdf-parse, with pdf.js told to print errors only: by default it logs every
 * font-program warning ("Warning: TT: undefined function: 21", "invalid
 * function id: 136"…) of PDFs that still read fine. Two module copies hold
 * the level: pdf.js (pdf-parse loads this same build) and pdf.worker.js, which
 * in Node runs in-process as a "fake worker" that never gets the main level —
 * so it is set through the worker's own "configure" message handler.
 */
let pdfjsQuiet = false
async function loadPdfParse() {
  // Dynamic import inside the function so Next never loads pdf-parse during the
  // build's page-data collection (its pdfjs dependency touches browser-only APIs).
  const pdfParse = (await import('pdf-parse/lib/pdf-parse.js')).default
  if (!pdfjsQuiet) {
    pdfjsQuiet = true
    try {
      const main = await import('pdf-parse/lib/pdf.js/v1.10.100/build/pdf.js')
      const lib = main.default ?? main
      const errorsOnly = lib.VERBOSITY_LEVELS?.errors ?? 0
      lib.verbosity = errorsOnly
      const worker = await import('pdf-parse/lib/pdf.js/v1.10.100/build/pdf.worker.js')
      const handler = worker.default?.WorkerMessageHandler ?? worker.WorkerMessageHandler
      handler?.setup(
        {
          on: (name: string, callback: (data: unknown) => unknown) => {
            if (name === 'configure') callback({ verbosity: errorsOnly })
          },
          send: () => undefined,
        },
        null
      )
    } catch {
      // Only log noise is at stake.
    }
  }
  return pdfParse
}

async function pdfToText(buffer: Buffer): Promise<string> {
  const pdfParse = await loadPdfParse()
  const result = await pdfParse(buffer)
  return (result.text ?? '').trim()
}

/** The minimal pdf.js page API pdf-parse hands to `pagerender`. */
interface PdfPageData {
  getTextContent(options: { normalizeWhitespace: boolean; disableCombineTextItems: boolean }): Promise<{
    items: { str: string; transform: number[] }[]
  }>
}

/**
 * The text of each PDF page (for citations with a page number), or null when
 * the buffer is not a PDF or cannot be read. Same line logic as pdf-parse's
 * default renderer; the plain-text extraction above is unchanged.
 */
export async function pdfPages(buffer: Buffer): Promise<string[] | null> {
  if (!looksLikePdf(buffer)) return null
  try {
    const pdfParse = await loadPdfParse()
    const pages: string[] = []
    await pdfParse(buffer, {
      pagerender: async (page: PdfPageData) => {
        const content = await page.getTextContent({ normalizeWhitespace: false, disableCombineTextItems: false })
        let lastY: number | null = null
        let text = ''
        for (const item of content.items) {
          const y = item.transform[5]
          text += lastY === null || lastY === y ? item.str : `\n${item.str}`
          lastY = y
        }
        pages.push(text)
        return text
      },
    })
    return pages.length > 0 ? pages : null
  } catch {
    return null
  }
}

function done(text: string, format: PliegoFormat): DocumentText {
  const trimmed = text.trim()
  return trimmed ? { text: cap(trimmed), format } : { text: null, reason: 'empty' }
}

// Archive entries tried in this order: PDF first (as before), then documents.
const ENTRY_PRIORITY = ['pdf', 'docx', 'odt', 'rtf', 'doc', 'zip']

/**
 * Extract the text of a pliego document. `name` (file name or URL) is only a
 * hint: formats are recognised by their content first.
 */
export async function extractDocumentText(buffer: Buffer, name = '', depth = 0): Promise<DocumentText> {
  if (looksLikePdf(buffer)) return done(await pdfToText(buffer), 'pdf')
  if (looksLikeRtf(buffer)) return done(rtfToText(buffer.toString('latin1')), 'rtf')
  if (looksLikeCfb(buffer)) {
    const text = legacyDocToText(buffer)
    return text ? done(text, 'doc') : { text: null, reason: 'legacy-doc' }
  }
  if (!looksLikeZip(buffer)) {
    return extensionOf(name) === 'doc' ? { text: null, reason: 'legacy-doc' } : { text: null, reason: 'unsupported' }
  }

  const zip = new AdmZip(buffer)
  const entries = zip.getEntries().filter((e) => !e.isDirectory)
  const byName = new Map(entries.map((e) => [e.entryName, e]))

  // A Word document (.docx) is a ZIP with word/document.xml.
  const wordXml = byName.get('word/document.xml')
  if (wordXml) return done(wordXmlToText(wordXml.getData().toString('utf8')), 'docx')
  // An OpenDocument text (.odt) is a ZIP with content.xml (+ mimetype).
  const odtXml = byName.get('content.xml')
  if (odtXml && (byName.has('mimetype') || extensionOf(name) === 'odt')) {
    return done(odtXmlToText(odtXml.getData().toString('utf8')), 'odt')
  }

  // A plain archive: the first readable document inside, PDFs first.
  if (depth >= MAX_ZIP_DEPTH) return { text: null, reason: 'zip-empty' }
  const candidates = entries
    .filter((e) => ENTRY_PRIORITY.includes(extensionOf(e.entryName)) && e.header.size <= MAX_ENTRY_BYTES)
    .sort((a, b) => ENTRY_PRIORITY.indexOf(extensionOf(a.entryName)) - ENTRY_PRIORITY.indexOf(extensionOf(b.entryName)))
  let sawLegacyDoc = false
  for (const entry of candidates) {
    const inner = await extractDocumentText(entry.getData(), entry.entryName, depth + 1)
    if (inner.text !== null) return inner
    if (inner.reason === 'legacy-doc') sawLegacyDoc = true
  }
  return { text: null, reason: sawLegacyDoc ? 'legacy-doc' : 'zip-empty' }
}
