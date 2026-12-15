// CRIBA2: the single matcher for company keywords and exclusions (pipeline
// keyword filter, exclusion filter and the onboarding sample). Token-based, so
// "pan" never matches "Pando", "PANEL" or "panceta", and a phrase keyword
// tolerates only connector words between its terms ("desarrollo software"
// matches "Desarrollo de software"). Pure.

/** Connector words ignored inside phrases (both in keywords and in the text). */
export const MATCH_STOPWORDS: ReadonlySet<string> = new Set([
  'de', 'del', 'la', 'las', 'el', 'los', 'y', 'e', 'o', 'para', 'por', 'en', 'a', 'al', 'con', 'sin', 'su', 'sus',
])

/**
 * Lowercase, strip diacritics, punctuation → space, collapse spaces, split.
 * "Desarrollo de Software (SIB)" → ["desarrollo", "de", "software", "sib"].
 */
export function matchTokens(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
}

/** Same word, tolerating a simple plural in either direction ("factura"/"facturas", "pan"/"panes"). */
export function tokensEqual(a: string, b: string): boolean {
  if (a === b) return true
  const [short, long] = a.length < b.length ? [a, b] : [b, a]
  return long === `${short}s` || long === `${short}es`
}

/** A keyword or exclusion ready to match: its significant (non-stopword) tokens. */
export interface MatchTerm {
  /** As the company wrote it (for logs and reasons). */
  term: string
  tokens: string[]
}

/** Compile terms once per run; a term made only of stopwords (or empty) is dropped. */
export function compileTerms(terms: readonly string[]): MatchTerm[] {
  return terms
    .map((term) => ({ term: term.trim(), tokens: matchTokens(term).filter((t) => !MATCH_STOPWORDS.has(t)) }))
    .filter((t) => t.tokens.length > 0)
}

/**
 * Whether the term occurs in the tokenized text: a one-word term as a whole
 * token; a phrase as its tokens in order with only stopwords between them.
 */
export function termMatchesTokens(term: MatchTerm, text: readonly string[]): boolean {
  const [first, ...rest] = term.tokens
  for (let i = 0; i < text.length; i++) {
    if (!tokensEqual(text[i], first)) continue
    let j = i + 1
    let ok = true
    for (const token of rest) {
      while (j < text.length && MATCH_STOPWORDS.has(text[j]) && !tokensEqual(text[j], token)) j++
      if (j < text.length && tokensEqual(text[j], token)) {
        j++
      } else {
        ok = false
        break
      }
    }
    if (ok) return true
  }
  return false
}

/** The first term found in the text, or null. */
export function findTerm(terms: readonly MatchTerm[], text: string | readonly string[]): MatchTerm | null {
  const tokens = typeof text === 'string' ? matchTokens(text) : text
  return terms.find((term) => termMatchesTokens(term, tokens)) ?? null
}

/** One-off check: does `term` occur in `text`? */
export function matchesTerm(term: string, text: string): boolean {
  return findTerm(compileTerms([term]), text) !== null
}
