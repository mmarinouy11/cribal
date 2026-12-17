import { compileTerms, findTerm, matchTokens } from '@/lib/text/keyword-match'
import { ambiguousEntry, screenAmbiguous } from './ambiguous'

// CRIBA2 Part 5: keywords written the way a Uruguayan public body writes a
// call ("pliego vocabulary"), shared by the onboarding configuration and the
// companies:regen-keywords script. The keyword filter matches whole words and
// tolerates s/es plurals and connector words (keyword-match.ts), so short,
// concrete terms catch far more than marketing phrases.

export const KEYWORD_COUNT = { min: 40, max: 60 }
export const EXCLUSION_COUNT = { min: 10, max: 15 }

/** The rules, in Spanish, as given to the model (both prompts). */
export const PLIEGO_KEYWORD_RULES = `CÓMO ESCRIBIR LAS KEYWORDS (vocabulario de pliego):
- Entre ${KEYWORD_COUNT.min} y ${KEYWORD_COUNT.max} keywords cortas (1 a 3 palabras), tal como las escribiría un organismo uruguayo en el objeto de un llamado o en el nombre de un ítem de ARCE.
- Sustantivos concretos: productos, servicios, insumos, equipos, materiales, tareas ("pan", "bizcochos", "desarrollo software", "mantenimiento software", "licencias").
- Incluí sinónimos y variantes locales de Uruguay ("bizcochos", "refuerzos", "pebetes", "masas", "facturas" para una panadería).
- NADA de frases de marketing ni adjetivos ("soluciones innovadoras", "alta calidad", "servicio integral").
- NADA de palabras genéricas que aparecen en cualquier llamado: "adquisición", "compra", "contratación", "servicio", "suministro", "insumos", "materiales", "equipos", "artículos", "varios".
- No hace falta repetir singular y plural ni poner "de/para/con": el filtro ya los tolera ("desarrollo software" encuentra "Desarrollo de software").
- Nunca nombres de organismos, departamentos ni lugares.
- Evitá palabras sueltas con más de un significado o de uso gramatical común en los pliegos: "marco" ("en el marco de…"), "sobre" ("montada sobre…"), "pastel" ("color pastel"), "aguja", "lana", "block" ("pillow block"), "pintura", "plancha", "banda", "juego", "pileta", "base", "cinta", "llave", "red", "hoja", "carga". En esos casos usá una frase de 2 o más palabras que no deje dudas ("pintura acrílica", "blocks de dibujo", "agujas de tejer", "marcos para cuadros").
- Cada keyword tiene que ser algo que la empresa venda o haga; nada de productos de otros rubros aunque suenen parecido.

CÓMO ESCRIBIR LAS EXCLUSIONES:
- Entre ${EXCLUSION_COUNT.min} y ${EXCLUSION_COUNT.max} términos que aparecen en llamados del mismo rubro pero que la empresa claramente NO provee.
- Nunca una palabra que forme parte de una keyword, ni una exclusión que descarte llamados de las keywords.`

export interface ProposedKeywords {
  keywords: string[]
  exclusions: string[]
}

/** Lowercased, accent-free comparison key of a term ("Desarrollo de Software" → "desarrollo de software"). */
export function termKey(term: string): string {
  return matchTokens(term).join(' ')
}

function dedupe(terms: readonly string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of terms) {
    const term = raw.replace(/\s+/g, ' ').trim()
    const key = termKey(term)
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(term)
  }
  return out
}

/**
 * Clean a model proposal (pure): trim and dedupe (accent/case-insensitive),
 * drop keywords longer than 4 words, replace or drop one-word ambiguous
 * keywords (ambiguous.ts), drop any exclusion that collides with a keyword
 * (either one matches the other's text), cap the counts.
 */
export function cleanProposal(raw: ProposedKeywords): ProposedKeywords {
  const keywords = screenAmbiguous(dedupe(raw.keywords).filter((k) => matchTokens(k).length <= 4)).keywords.slice(0, KEYWORD_COUNT.max)
  const keywordTerms = compileTerms(keywords)
  const exclusions = dedupe(raw.exclusions)
    .filter((e) => {
      const exclusion = compileTerms([e])
      if (exclusion.length === 0) return false
      const collides = keywords.some((k) => findTerm(exclusion, k) !== null) || findTerm(keywordTerms, e) !== null
      return !collides
    })
    .slice(0, EXCLUSION_COUNT.max)
  return { keywords, exclusions }
}

export interface TermDiff {
  kept: string[]
  added: string[]
  removed: string[]
}

/** Current vs proposed, compared accent/case-insensitively. Pure. */
export function termDiff(current: readonly string[], proposed: readonly string[]): TermDiff {
  const currentKeys = new Set(current.map(termKey))
  const proposedKeys = new Set(proposed.map(termKey))
  return {
    kept: proposed.filter((t) => currentKeys.has(termKey(t))),
    added: proposed.filter((t) => !currentKeys.has(termKey(t))),
    removed: current.filter((t) => !proposedKeys.has(termKey(t))),
  }
}

/** What a regeneration suggests for a company: the user (or --apply) picks. */
export interface KeywordSuggestions {
  /** Proposed keywords the company does not have. */
  add: string[]
  /**
   * Current keywords suggested for removal. Only one-word ambiguous ones (a
   * keyword the user wrote is never dropped otherwise), with the phrase that
   * replaces it when there is one.
   */
  remove: { term: string; replacement: string | null }[]
  /** Proposed exclusions the company does not have. */
  addExclusions: string[]
}

/** Current vs proposal → suggestions (pure). */
export function suggestKeywordChanges(
  current: { keywords: readonly string[]; exclusions: readonly string[] },
  proposal: ProposedKeywords
): KeywordSuggestions {
  const currentKeys = new Set(current.keywords.map(termKey))
  const remove = current.keywords.flatMap((term) => {
    const entry = ambiguousEntry(term)
    return entry ? [{ term, replacement: entry.replacement }] : []
  })
  const add = proposal.keywords.filter((k) => !currentKeys.has(termKey(k)))
  for (const { replacement } of remove) {
    if (replacement && !currentKeys.has(termKey(replacement)) && !add.some((k) => termKey(k) === termKey(replacement))) add.push(replacement)
  }
  const exclusionKeys = new Set(current.exclusions.map(termKey))
  return { add, remove, addExclusions: proposal.exclusions.filter((e) => !exclusionKeys.has(termKey(e))) }
}

/**
 * The lists after accepting some suggestions (pure): the removed ones go, the
 * added ones are appended (deduped), and any exclusion that collides with a
 * resulting keyword is left out.
 */
export function applyKeywordSuggestions(
  current: { keywords: readonly string[]; exclusions: readonly string[] },
  accepted: { add: readonly string[]; remove: readonly string[]; addExclusions: readonly string[] }
): { keywords: string[]; exclusions: string[] } {
  const removeKeys = new Set(accepted.remove.map(termKey))
  const keywords = dedupe([...current.keywords.filter((k) => !removeKeys.has(termKey(k))), ...accepted.add])
  const keywordTerms = compileTerms(keywords)
  const exclusions = dedupe([
    ...current.exclusions,
    ...accepted.addExclusions.filter((e) => {
      const exclusion = compileTerms([e])
      return exclusion.length > 0 && !keywords.some((k) => findTerm(exclusion, k) !== null) && findTerm(keywordTerms, e) === null
    }),
  ])
  return { keywords, exclusions }
}
