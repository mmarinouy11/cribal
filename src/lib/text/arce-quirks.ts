// AJUSTES1: ARCE publishes "¿" where its source text had a typographic dash
// or quote that got lost upstream. The UTF-8 bytes are a real U+00BF in the
// RSS feed, the detail page and the OCDS release alike, so it is not a decoding
// error on our side; the text has to be repaired. Examples seen in the feed:
//   "Filtros para dispensador de agua potable ¿ Marca CLEAR"   (dash)
//   "CD-2026-0313 ¿ REFACCIÓN Y CONSTRUCCIÓN…"                 (dash)
//   "Sector ¿A¿ del Edificio Comunal", "Laguna del Sauce ¿Sierra Ballena¿" (quotes)
// A real question ("¿Incluye instalación?") always closes with "?" and is left
// alone. Pure.

// "¿X¿" with no "?" inside: a word or phrase that was quoted. X does not start
// or end with a space, and the pair stands alone (start/space/punctuation on
// both sides).
const PAIRED_QUOTES = /(^|[\s([{«"'“,;:])¿([^\s¿?](?:[^¿?\n]{0,198}[^\s¿?])?)¿(?=$|[\s)\]}».,;:!"'”-])/gu

// A "¿" with spaces (or the text start/end) on both sides.
const SPACED = /(^|\s)¿(?=\s|$)/gu

/** True when the text after a "¿" reaches a "?" before the sentence ends. */
function questionFollows(after: string): boolean {
  const end = after.search(/[.!?\n]/u)
  return end >= 0 && after[end] === '?'
}

/** Repair ARCE's "¿" placeholders: spaced dashes → " – ", paired quotes → “…”. */
export function fixArceInvertedQuestion(text: string): string {
  if (!text || !text.includes('¿')) return text
  const quoted = text.replace(PAIRED_QUOTES, (_m, before: string, inner: string) => `${before}“${inner}”`)
  return quoted
    .replace(SPACED, (match: string, before: string, offset: number, whole: string) =>
      questionFollows(whole.slice(offset + match.length)) ? match : `${before}–`
    )
    .replace(/^–\s*/u, '')
    .replace(/\s*–$/u, '')
}
