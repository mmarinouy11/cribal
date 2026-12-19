import he from 'he'
import { fixArceInvertedQuestion } from './arce-quirks'

// MAIL1.2: ARCE's feed texts arrive with HTML entities and a trailing
// "Publicado: dd/mm/yyyy hh:mmhs" (e.g. "REACTIVOS Publicado:&nbsp;14/12/2026
// 11:00hs"), which the e-mails showed as "&amp;nbsp;". Pure.

// A final "Publicado: 14/12/2026 11:00hs" (":" or ".", any spaces and case,
// the time and "hs" optional), with an optional "|" or "-" before it.
const PUBLISHED_SUFFIX = /\s*(?:[|–—-]\s*)?publicado\s*[:.]?\s*\d{1,2}\/\d{1,2}\/\d{2,4}(?:\s*\d{1,2}:\d{2}\s*(?:hs?\.?)?)?\s*$/i

/**
 * Decode entities, normalize spaces (NBSP included), drop a trailing
 * "Publicado: <date>" and repair ARCE's "¿" placeholders (AJUSTES1).
 */
export function cleanTenderTitle(raw: string): string {
  const decoded = he.decode(raw ?? '')
  const spaced = decoded.replace(/[\s ]+/g, ' ')
  return fixArceInvertedQuestion(spaced.replace(PUBLISHED_SUFFIX, '').trim())
}
