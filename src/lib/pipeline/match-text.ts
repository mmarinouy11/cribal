import { findTerm, matchTokens, type MatchTerm } from '@/lib/text/keyword-match'
import { stripClosingMetadata } from '@/lib/tenders/object-text'

// CRIBA2: the text a tender's keywords and exclusions are searched in. Only
// what is being bought: the title without its "Tipo NNN/AAAA - Organismo |
// Unidad" header, the call's object from the detail page, the RSS description
// and the names of its items (stored on global_tenders by the 12:00 shared
// ingestion, before the per-company criba). Never the buyer (organismo /
// unidad) nor the procedure type: "pan" must not hit "Centro Auxiliar de Pando".
// Pure.

/** What the shared ingestion knows about a tender (global_tenders), if anything. */
export interface TenderMatchData {
  itemNames: string[]
  articleCodes: string[]
  /** Buy-object one-liner from the detail page. */
  objectDescription?: string | null
}

/** Tokenized match text: the object (title/object/description) and each item apart. */
export interface TenderMatchText {
  object: string[]
  items: string[][]
}

// "Licitación Abreviada 104219/2026 - " — anything up to the "N/AAAA -" number.
const PROCEDURE_HEADER = /^[^|]*?\d+\s*\/\s*\d+\s*[-:–—]\s*/

// Between fields, so a phrase never spans the title and the description.
const FIELD_BREAK = '#'

/**
 * The object part of an RSS title and its buyer segments. "Compra Directa
 * 90122/2026 - OSE | Gerencia de Compras" is all header + buyer → no object;
 * a plain title ("REACTIVOS") is all object; "Objeto | Organismo" keeps the
 * object and treats what follows "|" as buyer.
 */
export function splitTenderTitle(title: string): { object: string; buyer: string[] } {
  const header = title.match(PROCEDURE_HEADER)
  if (header) {
    const buyer = title.slice(header[0].length).split('|').map((s) => s.trim()).filter(Boolean)
    return { object: '', buyer }
  }
  const [object, ...buyer] = title.split('|').map((s) => s.trim())
  return { object: object ?? '', buyer: buyer.filter(Boolean) }
}

/** Remove every occurrence of the phrase (as consecutive tokens) from the tokens. */
function removePhrase(tokens: string[], phrase: string[]): string[] {
  if (phrase.length === 0) return tokens
  const out: string[] = []
  for (let i = 0; i < tokens.length; ) {
    if (phrase.every((p, k) => tokens[i + k] === p)) {
      i += phrase.length
      continue
    }
    out.push(tokens[i])
    i++
  }
  return out
}

/** Tokens of a free text with the procedure header, closing metadata and buyer names removed. */
function cleanTokens(text: string, buyer: string[][]): string[] {
  const stripped = stripClosingMetadata(text.replace(PROCEDURE_HEADER, '')).replace(/publicad[oa]\s*:.*$/i, '')
  return buyer.reduce((tokens, phrase) => removePhrase(tokens, phrase), matchTokens(stripped))
}

export function tenderMatchText(
  tender: { title: string; description: string; organismo?: string },
  data?: TenderMatchData
): TenderMatchText {
  const { object, buyer } = splitTenderTitle(tender.title)
  const buyerPhrases = [...buyer, tender.organismo ?? ''].map(matchTokens).filter((p) => p.length > 0)
  const fields = [
    matchTokens(stripClosingMetadata(object)),
    cleanTokens(data?.objectDescription ?? '', buyerPhrases),
    cleanTokens(tender.description, buyerPhrases),
  ].filter((f) => f.length > 0)
  return {
    object: fields.flatMap((f, i) => (i === 0 ? f : [FIELD_BREAK, ...f])),
    items: (data?.itemNames ?? []).map(matchTokens).filter((t) => t.length > 0),
  }
}

/** Where a term was found: in the object, only in an item, or nowhere. */
export type MatchPlace = 'object' | 'item' | null

export function findTermIn(terms: readonly MatchTerm[], text: TenderMatchText): { term: MatchTerm; place: Exclude<MatchPlace, null> } | null {
  const inObject = findTerm(terms, text.object)
  if (inObject) return { term: inObject, place: 'object' }
  for (const item of text.items) {
    const inItem = findTerm(terms, item)
    if (inItem) return { term: inItem, place: 'item' }
  }
  return null
}

/**
 * The exclusion rule (CRIBA2): an exclusion found in the object excludes the
 * call; one found ONLY in an item excludes it unless a company keyword is found
 * in the object (a call whose object is what the company sells is not dropped
 * because one of its items mentions an excluded word). Returns the exclusion
 * that applies, or null.
 */
export function applicableExclusion(
  exclusions: readonly MatchTerm[],
  keywords: readonly MatchTerm[],
  text: TenderMatchText
): MatchTerm | null {
  const hit = findTermIn(exclusions, text)
  if (!hit) return null
  if (hit.place === 'object') return hit.term
  return findTerm(keywords, text.object) ? null : hit.term
}
