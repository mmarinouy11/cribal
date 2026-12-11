import { normalizeForQuote } from './verify'

// Token similarity used to match texts that say the same thing with small
// differences (requirement titles across regenerations, a particular that
// repeats a requirement, a marker that names a requested datum). Pure.

const STOP = new Set(['de', 'del', 'la', 'las', 'el', 'los', 'y', 'o', 'en', 'a', 'al', 'con', 'por', 'para', 'un', 'una', 'que', 'se'])

/** Content tokens of a text (normalised, no stop words). */
export function tokens(text: string): string[] {
  return normalizeForQuote(text)
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 0 && !STOP.has(t))
}

/** Dice coefficient over the token multisets: 1 = same words, 0 = none in common. */
export function tokenSimilarity(a: string, b: string): number {
  const ta = tokens(a)
  const tb = tokens(b)
  if (ta.length === 0 || tb.length === 0) return 0
  const counts = new Map<string, number>()
  for (const t of ta) counts.set(t, (counts.get(t) ?? 0) + 1)
  let common = 0
  for (const t of tb) {
    const n = counts.get(t) ?? 0
    if (n > 0) {
      common++
      counts.set(t, n - 1)
    }
  }
  return (2 * common) / (ta.length + tb.length)
}
