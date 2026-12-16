import { matchTokens, MATCH_STOPWORDS, tokensEqual } from '@/lib/text/keyword-match'

// CRIBA2.1 Part 3: single words that, matched as whole words, bring junk —
// they are polysemous or common in the grammar of a pliego ("en el marco
// del…", "montada sobre…", "color pastel", "pillow block"). As a ONE-word
// keyword they are dropped or replaced by a 2+ word phrase; inside a phrase
// ("pintura acrílica", "agujas de tejer") they are fine.

/** Singular, accent-free form → suggested phrase (null: drop it, no safe phrase). */
export const AMBIGUOUS_SINGLE_WORDS: Readonly<Record<string, string | null>> = {
  marco: 'marcos para cuadros',
  sobre: 'sobres de papel',
  pastel: 'tortas y pasteles',
  aguja: 'agujas de tejer',
  lana: 'lana para tejer',
  block: 'blocks de dibujo',
  pintura: 'pintura acrílica',
  plancha: null,
  banda: null,
  juego: null,
  pileta: null,
  roller: null,
  base: null,
  cinta: null,
  llave: null,
  red: null,
  hoja: null,
  pie: null,
  carga: null,
  cola: null,
  linea: null,
  punto: null,
  cuerpo: null,
  campo: null,
}

const AMBIGUOUS_KEYS = Object.keys(AMBIGUOUS_SINGLE_WORDS)

/**
 * The ambiguous entry a keyword is, when it is ONE significant word of the
 * list (plurals tolerated: "marcos", "pinturas"); null otherwise. Pure.
 */
export function ambiguousEntry(keyword: string): { word: string; replacement: string | null } | null {
  const tokens = matchTokens(keyword).filter((t) => !MATCH_STOPWORDS.has(t))
  if (tokens.length !== 1) return null
  const word = AMBIGUOUS_KEYS.find((key) => tokensEqual(key, tokens[0]))
  return word ? { word, replacement: AMBIGUOUS_SINGLE_WORDS[word] } : null
}

/**
 * Screen a list of GENERATED keywords: a one-word ambiguous keyword is
 * replaced by its suggested phrase (unless already there) or dropped. Pure.
 */
export function screenAmbiguous(keywords: readonly string[]): { keywords: string[]; dropped: string[] } {
  const out: string[] = []
  const dropped: string[] = []
  const push = (term: string) => {
    if (!out.some((k) => sameTerm(k, term))) out.push(term)
  }
  for (const keyword of keywords) {
    const entry = ambiguousEntry(keyword)
    if (!entry) {
      push(keyword)
      continue
    }
    dropped.push(keyword)
    if (entry.replacement) push(entry.replacement)
  }
  return { keywords: out, dropped }
}

function sameTerm(a: string, b: string): boolean {
  return matchTokens(a).join(' ') === matchTokens(b).join(' ')
}
