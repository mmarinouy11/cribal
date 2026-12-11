import type { Requirement, RequirementHandling } from './schema'
import { normalizeForQuote } from './verify'
import { tokenSimilarity } from './similarity'
import { requirementHandling } from './requirements'

// Stable marks across regenerations. A requirement's key comes from its title,
// so a regeneration can rename it and the companies' marks (requirement_checks)
// would be lost. When a call's conditions are replaced, the new requirements
// are matched with the old ones and every check is moved to the new key.
// Pure, unit-tested; the I/O lives in generate.ts.

export const TITLE_SIMILARITY = 0.8

/** Prefix of the rows the proposal coverage writes (never a person's mark). */
export const AUTO_PREFIX = 'auto:'

export interface RequirementMatch {
  /** Old key → new key, for every old requirement that has a new counterpart. */
  mapping: Map<string, string>
  /** Old requirements with no counterpart (they "ya no figuran en el pliego actual"). */
  removed: Requirement[]
  /** New keys whose requirement changed handling (IN_PROPOSAL ↔ EXTERNAL…): their auto rows go. */
  handlingChanged: string[]
}

/**
 * Match old and new requirements, one to one: the same key first; then the
 * same category with title similarity ≥ 0.8; then the same normalised citation.
 */
export function matchRequirements(oldReqs: readonly Requirement[], newReqs: readonly Requirement[]): RequirementMatch {
  const mapping = new Map<string, string>()
  const taken = new Set<string>()
  const pair = (o: Requirement, n: Requirement) => {
    mapping.set(o.key, n.key)
    taken.add(n.key)
  }
  const newByKey = new Map(newReqs.map((r) => [r.key, r]))
  for (const o of oldReqs) {
    const n = newByKey.get(o.key)
    if (n && !taken.has(n.key)) pair(o, n)
  }
  // Similar titles in the same category, best pairs first.
  const candidates: { o: Requirement; n: Requirement; score: number }[] = []
  for (const o of oldReqs) {
    if (mapping.has(o.key)) continue
    for (const n of newReqs) {
      if (taken.has(n.key) || n.category !== o.category) continue
      const score = tokenSimilarity(o.title, n.title)
      if (score >= TITLE_SIMILARITY) candidates.push({ o, n, score })
    }
  }
  for (const c of candidates.sort((a, b) => b.score - a.score)) {
    if (!mapping.has(c.o.key) && !taken.has(c.n.key)) pair(c.o, c.n)
  }
  // The same citation.
  for (const o of oldReqs) {
    if (mapping.has(o.key)) continue
    const quote = citationKey(o.citation.quote)
    const n = newReqs.find((r) => !taken.has(r.key) && citationKey(r.citation.quote) === quote)
    if (n) pair(o, n)
  }
  const handlingChanged: string[] = []
  for (const o of oldReqs) {
    const nk = mapping.get(o.key)
    const n = nk ? newByKey.get(nk) : undefined
    if (n && requirementHandling(o) !== requirementHandling(n)) handlingChanged.push(n.key)
  }
  return { mapping, removed: oldReqs.filter((o) => !mapping.has(o.key)), handlingChanged }
}

/** A citation compared across regenerations: normalised, without its closing punctuation. */
function citationKey(quote: string): string {
  return normalizeForQuote(quote).replace(/[\s.,;:]+$/, '')
}

export interface CheckRow {
  id: string
  opportunityId: string
  requirementKey: string
}

/**
 * Where each check goes: its new key when it moves; when the new key is
 * already taken in that opportunity by a row that stays, the moving row
 * keeps its old key (if free in the end) or gets a unique orphan key — a
 * person's mark is never deleted. Returns only the rows whose key changes.
 */
export function planRemap(rows: readonly CheckRow[], mapping: ReadonlyMap<string, string>): { id: string; key: string }[] {
  const moving = rows.filter((r) => mapping.has(r.requirementKey) && mapping.get(r.requirementKey) !== r.requirementKey)
  const movingIds = new Set(moving.map((r) => r.id))
  const used = new Set(rows.filter((r) => !movingIds.has(r.id)).map((r) => `${r.opportunityId}\u0000${r.requirementKey}`))
  const out: { id: string; key: string }[] = []
  for (const r of moving) {
    const wanted = mapping.get(r.requirementKey) as string
    const options = [wanted, r.requirementKey, `${r.requirementKey}~${r.id.slice(0, 8)}`]
    const key = options.find((k) => !used.has(`${r.opportunityId}\u0000${k}`)) as string
    used.add(`${r.opportunityId}\u0000${key}`)
    if (key !== r.requirementKey) out.push({ id: r.id, key })
  }
  return out
}

/**
 * A row written by the proposal coverage, not by a person: "auto:" note. Rows
 * written by coverage before the prefix existed (DONE with an excerpt on a
 * requirement the proposal resolves — the checklist never offered manual
 * marks there) count as automatic too.
 */
export function isAutoCheck(
  row: { status: string; note: string | null },
  handling: RequirementHandling | null
): boolean {
  if (row.note?.startsWith(AUTO_PREFIX)) return true
  return handling === 'IN_PROPOSAL' && row.status === 'DONE' && row.note !== null
}

/** The excerpt of an automatic coverage row. */
export function autoExcerpt(note: string): string {
  return note.startsWith(AUTO_PREFIX) ? note.slice(AUTO_PREFIX.length) : note
}

/** A requirement key without the "~<id>" suffix a mark gets when its key was taken. */
export function baseKey(key: string): string {
  return key.split('~')[0]
}

/**
 * Re-attach marks left in "Ya no figuran en el pliego actual" by a bad
 * regeneration (e.g. one whose requirements call failed): each orphan key
 * (not a current requirement) whose retired title is similar (≥ 0.8) to a
 * current requirement's title — or whose base key is now current — maps to
 * that requirement. One old key per current requirement, best pairs first.
 * Pure; the caller moves the rows with planRemap (a person's mark is never
 * deleted nor overwritten).
 */
export function restoreMapping(
  orphanKeys: readonly string[],
  retired: readonly { key: string; title: string }[],
  current: readonly Pick<Requirement, 'key' | 'title'>[]
): Map<string, string> {
  const live = new Set(current.map((r) => r.key))
  const titles = new Map(retired.map((r) => [r.key, r.title]))
  const mapping = new Map<string, string>()
  const taken = new Set<string>()
  const keys = [...new Set(orphanKeys)].filter((k) => !live.has(k))
  for (const k of keys) {
    if (live.has(baseKey(k)) && !taken.has(baseKey(k))) {
      mapping.set(k, baseKey(k))
      taken.add(baseKey(k))
    }
  }
  const candidates: { from: string; to: string; score: number }[] = []
  for (const k of keys) {
    if (mapping.has(k)) continue
    const title = titles.get(k) ?? titles.get(baseKey(k)) ?? baseKey(k).replace(/-/g, ' ')
    for (const r of current) {
      const score = tokenSimilarity(title, r.title)
      if (score >= TITLE_SIMILARITY) candidates.push({ from: k, to: r.key, score })
    }
  }
  for (const c of candidates.sort((a, b) => b.score - a.score)) {
    if (!mapping.has(c.from) && !taken.has(c.to)) {
      mapping.set(c.from, c.to)
      taken.add(c.to)
    }
  }
  return mapping
}
