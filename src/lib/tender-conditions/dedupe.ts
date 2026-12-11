import type { Particular, Requirement } from './schema'
import { normalizeForQuote } from './verify'
import { tokenSimilarity } from './similarity'

// Each datum in one place (PROP1 follow-up): a particular that repeats a
// requirement is dropped — same citation (one contains the other, normalised)
// or similar text (≥ 0.8). Production, CD 126: the particular "Alcance de la
// instalación" repeated the requirement "Incluir todos los insumos y
// materiales requeridos para la instalación". Pure.

export const DUPLICATE_SIMILARITY = 0.8

function sameCitation(a: string, b: string): boolean {
  const x = normalizeForQuote(a)
  const y = normalizeForQuote(b)
  if (!x || !y) return false
  return x.includes(y) || y.includes(x) || tokenSimilarity(x, y) >= DUPLICATE_SIMILARITY
}

/** Whether a particular says what a requirement already says. */
export function particularRepeatsRequirement(p: Particular, r: Requirement): boolean {
  return (
    sameCitation(p.citation.quote, r.citation.quote) ||
    tokenSimilarity(`${p.title} ${p.detail}`, `${r.title} ${r.detail ?? ''}`) >= DUPLICATE_SIMILARITY
  )
}

export function dedupeParticulars(
  particulars: readonly Particular[],
  requirements: readonly Requirement[]
): { kept: Particular[]; dropped: { particular: Particular; requirement: Requirement }[] } {
  const kept: Particular[] = []
  const dropped: { particular: Particular; requirement: Requirement }[] = []
  for (const p of particulars) {
    const twin = requirements.find((r) => particularRepeatsRequirement(p, r))
    if (twin) dropped.push({ particular: p, requirement: twin })
    else kept.push(p)
  }
  return { kept, dropped }
}
