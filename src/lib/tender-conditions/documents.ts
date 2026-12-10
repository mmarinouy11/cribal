import { createHash } from 'node:crypto'

// The documents of a call, read from its cached ARCE detail page: every link to
// a document file (pliego, annexes, clarifications…), the pliego (/Pliegos/)
// first. Pure; the fetch + text extraction lives in generate.ts.

const ARCE_BASE = 'https://www.comprasestatales.gub.uy'
const DOC_EXTENSIONS = /\.(?:pdf|zip|docx?|odt|rtf)(?:\?[^"#]*)?$/i

export interface TenderDocument {
  /** File name (shown in citations). */
  name: string
  url: string
}

function decode(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
}

function absolute(href: string): string {
  if (/^https?:\/\//i.test(href)) return href
  return `${ARCE_BASE}${href.startsWith('/') ? '' : '/'}${href}`
}

function fileName(url: string): string {
  const path = url.split(/[?#]/)[0]
  const last = path.slice(path.lastIndexOf('/') + 1)
  try {
    return decodeURIComponent(last) || last
  } catch {
    return last
  }
}

/** Every document link of a detail page, deduplicated, the /Pliegos/ ones first. */
export function extractDocumentLinks(html: string | null | undefined): TenderDocument[] {
  if (!html) return []
  const seen = new Set<string>()
  const docs: TenderDocument[] = []
  for (const m of html.matchAll(/<a\b[^>]*\bhref="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = decode(m[1]).trim()
    if (!DOC_EXTENSIONS.test(href)) continue
    const url = absolute(href)
    if (seen.has(url)) continue
    seen.add(url)
    docs.push({ name: fileName(url), url })
  }
  const isPliego = (d: TenderDocument) => /\/Pliegos\//i.test(d.url)
  return [...docs.filter(isPliego), ...docs.filter((d) => !isPliego(d))]
}

/** Hash of the document list and of each document's extracted text: changes with any annex or edit. */
export function sourceHash(docs: readonly { name: string; url: string; text: string }[]): string {
  const h = createHash('sha256')
  for (const d of [...docs].sort((a, b) => a.url.localeCompare(b.url))) {
    h.update(d.url)
    h.update('\u0000')
    h.update(d.text)
    h.update('\u0001')
  }
  return h.digest('hex')
}
