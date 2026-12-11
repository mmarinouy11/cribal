import type { Citation, TenderConditionsData } from './schema'

// Anti-hallucination check: every citation's quote must appear in the text
// extracted from the cited document. Both sides are normalised (accents,
// case, quotes, dashes, line-break hyphenation, N°/Nº/No., ligatures,
// non-breaking spaces, bullets and numbering at line start). Without an exact
// normalised match, an approximate one (a window of the document with token
// similarity ≥ 0.9) marks the citation verified="approx" ("Cita aproximada").
// A quote not found keeps its data, verified=false ("Sin verificar"), and the
// closest fragment of the document is reported for the log. Pure, unit-tested.

export const APPROX_THRESHOLD = 0.9

const LIGATURES: Record<string, string> = { 'ﬀ': 'ff', 'ﬁ': 'fi', 'ﬂ': 'fl', 'ﬃ': 'ffi', 'ﬄ': 'ffl', 'ﬅ': 'st', 'ﬆ': 'st' }

/** Bullets and list numbering at the start of a line ("• ", "- ", "a) ", "1. ", "1.2.3) ", "IV. "). */
const LINE_MARKER = /^[ \t]*(?:[•·▪◦●○■□➢►\-*–—]+|\(?(?:\d{1,3}(?:\.\d{1,3})*|[a-z]|[ivxlc]{1,5})[.)-](?=\s))[ \t]*/gim

/** Text normalised for quote matching. */
export function normalizeForQuote(text: string): string {
  return (
    text
      .replace(/[ﬀ-ﬆ]/g, (ch) => LIGATURES[ch] ?? ch)
      .replace(/[­​-‍⁠﻿]/g, '') // soft hyphen, zero-width characters
      .replace(/[   ]/g, ' ') // non-breaking spaces
      .replace(/[‐‑‒–—―−]/g, '-')
      .replace(/-[ \t]*\r?\n[ \t]*/g, '') // words hyphenated across lines in PDFs ("instala-\nción")
      .replace(LINE_MARKER, '')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[“”«»„‟"‹›]/g, '"')
      .replace(/[‘’‚‛`´]/g, "'")
      .toLowerCase()
      // N°, Nº, N.º, No., Nro., Núm. before a number → "nro"
      .replace(/\b(?:n\s*\.?\s*[°º]|nro\.?|num\.?|no\.)\s*(?=\d)/g, 'nro ')
      .replace(/\s+/g, ' ')
      .trim()
  )
}

/** Whether `quote` appears in `documentText` (normalised; an ellipsis in the quote splits it in parts, in order). */
export function quoteAppears(quote: string, documentText: string): boolean {
  return quoteAppearsIn(normalizeForQuote(quote), normalizeForQuote(documentText))
}

function quoteAppearsIn(normalizedQuote: string, haystack: string): boolean {
  const parts = normalizedQuote
    .split(/\s*(?:\.\.\.|…)\s*/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0)
  if (parts.length === 0) return false
  let from = 0
  for (const part of parts) {
    const at = haystack.indexOf(part, from)
    if (at < 0) return false
    from = at + part.length
  }
  return true
}

function wordsOf(normalized: string): string[] {
  return normalized
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
}

/**
 * The window of the document most similar to the quote (Dice coefficient over
 * word counts; windows of the quote's length, slid one word at a time).
 */
export function closestFragment(quote: string, documentText: string): { similarity: number; fragment: string } {
  const q = wordsOf(normalizeForQuote(quote))
  const d = wordsOf(normalizeForQuote(documentText))
  if (q.length === 0 || d.length === 0) return { similarity: 0, fragment: '' }
  const n = Math.min(q.length, d.length)
  const need = new Map<string, number>()
  for (const w of q) need.set(w, (need.get(w) ?? 0) + 1)
  const have = new Map<string, number>()
  let common = 0
  const add = (w: string) => {
    const h = (have.get(w) ?? 0) + 1
    have.set(w, h)
    if (h <= (need.get(w) ?? 0)) common++
  }
  const remove = (w: string) => {
    const h = have.get(w) ?? 0
    if (h <= (need.get(w) ?? 0)) common--
    have.set(w, h - 1)
  }
  for (let i = 0; i < n; i++) add(d[i])
  let best = common
  let bestAt = 0
  for (let i = n; i < d.length; i++) {
    add(d[i])
    remove(d[i - n])
    if (common > best) {
      best = common
      bestAt = i - n + 1
    }
  }
  return { similarity: (2 * best) / (q.length + n), fragment: d.slice(bestAt, bestAt + n).join(' ') }
}

export type CitationCheck = { verified: true | 'approx'; similarity: number } | { verified: false; similarity: number; fragment: string }

/** Exact (normalised) match, else approximate (≥ 0.9), else not found with the closest fragment. */
export function checkQuote(quote: string, documentText: string): CitationCheck {
  if (quoteAppears(quote, documentText)) return { verified: true, similarity: 1 }
  const closest = closestFragment(quote, documentText)
  if (closest.similarity >= APPROX_THRESHOLD) return { verified: 'approx', similarity: closest.similarity }
  return { verified: false, similarity: closest.similarity, fragment: closest.fragment }
}

/** Every citation of the extraction, in a stable order. */
export function allCitations(data: TenderConditionsData): Citation[] {
  const out: Citation[] = []
  for (const r of data.requirements) out.push(r.citation)
  for (const field of Object.values(data.quoting)) if (field) out.push(field.citation)
  for (const field of Object.values(data.dates)) if (field) out.push(field.citation)
  for (const c of data.evaluationCriteria) out.push(c.citation)
  for (const p of data.particulars ?? []) out.push(p.citation)
  return out
}

export interface VerificationCount {
  total: number
  /** Exact and approximate matches. */
  verified: number
  approx?: number
}

/** A citation not found, for the log: its quote and the closest fragment of its document. */
export interface UnverifiedCitation {
  document: string
  quote: string
  fragment: string
  similarity: number
}

/**
 * Mark every citation (in place) verified / "approx" / not, against the texts
 * by document name (case-insensitive). A citation of an unknown document is
 * not verified. `unverified` collects what was not found, for the log.
 */
export function verifyCitations(
  data: TenderConditionsData,
  textsByDocument: ReadonlyMap<string, string>,
  unverified: UnverifiedCitation[] = []
): VerificationCount {
  const byLower = new Map([...textsByDocument].map(([name, text]) => [name.toLowerCase(), text]))
  const citations = allCitations(data)
  let verified = 0
  let approx = 0
  for (const c of citations) {
    const text = byLower.get(c.document.toLowerCase())
    if (text === undefined) {
      c.verified = false
      unverified.push({ document: c.document, quote: c.quote, fragment: '(documento desconocido)', similarity: 0 })
      continue
    }
    const check = checkQuote(c.quote, text)
    c.verified = check.verified
    if (check.verified === false) {
      unverified.push({ document: c.document, quote: c.quote, fragment: check.fragment, similarity: check.similarity })
      continue
    }
    verified++
    if (check.verified === 'approx') approx++
  }
  return { total: citations.length, verified, approx }
}
