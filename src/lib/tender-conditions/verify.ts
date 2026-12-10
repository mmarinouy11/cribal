import type { Citation, TenderConditionsData } from './schema'

// Anti-hallucination check: every citation's quote must appear in the text
// extracted from the cited document (spaces, case, accents, quotes and dashes
// normalised). A quote that is not found keeps its data but is marked
// verified=false (shown as "Sin verificar"). Pure, unit-tested.

/** Text normalised for quote matching. */
export function normalizeForQuote(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[“”«»"]/g, '"')
    .replace(/[‘’`´]/g, "'")
    .replace(/[‐‑‒–—―]/g, '-')
    .replace(/-\s*\n\s*/g, '') // words hyphenated across lines in PDFs
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/** Whether `quote` appears in `documentText` (normalised; an ellipsis in the quote splits it in parts, in order). */
export function quoteAppears(quote: string, documentText: string): boolean {
  const haystack = normalizeForQuote(documentText)
  const parts = normalizeForQuote(quote)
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
  verified: number
}

/**
 * Mark every citation verified / not (in place) against the texts by document
 * name (case-insensitive). A citation of an unknown document is not verified.
 */
export function verifyCitations(
  data: TenderConditionsData,
  textsByDocument: ReadonlyMap<string, string>
): VerificationCount {
  const byLower = new Map([...textsByDocument].map(([name, text]) => [name.toLowerCase(), text]))
  const citations = allCitations(data)
  let verified = 0
  for (const c of citations) {
    const text = byLower.get(c.document.toLowerCase())
    c.verified = text !== undefined && quoteAppears(c.quote, text)
    if (c.verified) verified++
  }
  return { total: citations.length, verified }
}
