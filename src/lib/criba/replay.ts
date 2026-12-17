import type { NormalizedTender } from '@/lib/pipeline/normalizer'
import type { TenderItemsForMatch } from '@/lib/pipeline/keywordFilter'
import { keywordHit } from '@/lib/pipeline/keywordFilter'
import { COMPANY_EXCLUSION_PREFIX } from '@/lib/pipeline/exclusionFilter'
import { screenTenders } from '@/lib/pipeline/screen'
import type { ClosingFacts } from '@/lib/pipeline/closed-filter'
import { CLOSED_BEFORE_AI_NOTE } from '@/lib/opportunities/closing-evidence'
import { splitTenderTitle, type TenderMatchData } from '@/lib/pipeline/match-text'
import { compileTerms } from '@/lib/text/keyword-match'
import { legacyExclusion, legacyKeywordHit } from './legacy-filter'

// CRIBA2 Part 6: compare the old keyword/exclusion filter with the new one
// (Parts 2+3) over the tenders that passed the date filter. Read-only and,
// apart from the console line filterExclusions prints, pure.

export interface ReplayCompany {
  id: string
  companyName: string
  description: string | null
  capabilities: string[]
  relevantKeywords: string[]
  /** "Keywords excluidas" of Configuración (applied by the new filter since CRIBA2.1). */
  excludedKeywords: string[]
  excludedProducts: string[]
  catalogArticleIds: number[]
}

export interface ReplayRow {
  tender: NormalizedTender
  /** global_tenders data for the new match text (items, object). */
  data?: TenderMatchData
  /** Items of a generic tender, as the old filter used them. */
  genericItems?: TenderItemsForMatch
}

export interface ReplayEntry {
  tenderId: string
  object: string
  organismo: string
  /** Old: the keyword that matched (or null) and the exclusion that dropped it. */
  oldKeyword: string | null
  oldExclusion: string | null
  /** New: how it passes ('keyword "x" (objeto)', 'catálogo 7061') or null, and its exclusion. */
  newHit: string | null
  newExclusion: string | null
}

export interface ReplayResult {
  total: number
  oldPassed: number
  newPassed: number
  /** Pass the new filter, not the old one. */
  gained: ReplayEntry[]
  /** Passed the old filter, not the new one. */
  lost: ReplayEntry[]
  /** Open, not excluded, rejected by the new keyword filter: what the triage would see. */
  triageCandidates: ReplayRow[]
  /** Dropped first as already closed (awarded, closing past, undated and old). */
  closed: ReplayEntry[]
  /** Dropped by the company's own exclusions (Configuración → Filtros). */
  ownExcluded: ReplayEntry[]
  byTenderId: Map<string, ReplayEntry>
}

const SHORT = 90

/** What is being bought, for the report: the title's object, the detail object or the description. */
export function replayObject(row: ReplayRow): string {
  const text =
    splitTenderTitle(row.tender.title).object || row.data?.objectDescription?.trim() || row.tender.description.trim() || row.tender.title
  return text.length > SHORT ? `${text.slice(0, SHORT)}…` : text
}

export function replayOrganismo(tender: NormalizedTender): string {
  return splitTenderTitle(tender.title).buyer[0] || tender.organismo || '—'
}

/**
 * Old filter with the company's stored keywords; new filter with `newKeywords`
 * and `newExclusions` (the stored ones, or the suggestions applied with
 * --keywords proposed). The old filter never applied the company's exclusions.
 */
export function compareFilters(
  company: ReplayCompany,
  rows: ReplayRow[],
  newKeywords: string[],
  newExclusions: string[] = company.excludedKeywords,
  closingFacts: ReadonlyMap<string, ClosingFacts> = new Map(),
  now: Date = new Date()
): ReplayResult {
  const relevant = compileTerms(newKeywords)
  const catalog = new Set(company.catalogArticleIds.map(String))
  const dataMap = new Map(rows.flatMap((r) => (r.data ? [[r.tender.tenderId, r.data] as const] : [])))
  // Same order as the pipeline (CRIBA2.3): closed → exclusions → keywords → triage.
  const screen = screenTenders({
    tenders: rows.map((r) => r.tender),
    company: { ...company, relevantKeywords: newKeywords, excludedKeywords: newExclusions },
    closingFacts,
    matchData: dataMap,
    now,
  })
  const closedIds = new Map(screen.closed.map((c) => [c.tender.opportunityId, CLOSED_BEFORE_AI_NOTE[c.reason]]))
  const excluded = new Map(screen.excluded.map((r) => [r.tender.opportunityId, r.reason]))
  const triageIds = new Set(screen.triageEligible.map((t) => t.opportunityId))
  const result: ReplayResult = {
    total: rows.length,
    oldPassed: 0,
    newPassed: 0,
    gained: [],
    lost: [],
    triageCandidates: [],
    closed: [],
    ownExcluded: [],
    byTenderId: new Map(),
  }
  for (const row of rows) {
    const { tender } = row
    const oldKeyword = legacyKeywordHit(tender, company.relevantKeywords, row.genericItems, company.catalogArticleIds)
    const oldExclusion = oldKeyword ? legacyExclusion(tender, company.excludedProducts, company.relevantKeywords) : null
    const hit = relevant.length === 0 ? null : keywordHit(tender, relevant, row.data, catalog)
    const newHit =
      relevant.length === 0
        ? '(sin keywords: pasa todo)'
        : hit === null
          ? null
          : 'term' in hit
            ? `keyword "${hit.term}" (${hit.place === 'object' ? 'objeto' : 'ítem'})`
            : `catálogo ${hit.catalogCode}`
    const closedNote = closedIds.get(tender.opportunityId) ?? null
    const newExclusion = closedNote ? `cerrado: ${closedNote}` : (excluded.get(tender.opportunityId) ?? null)
    const entry: ReplayEntry = {
      tenderId: tender.tenderId,
      object: replayObject(row),
      organismo: replayOrganismo(tender),
      oldKeyword,
      oldExclusion,
      newHit,
      newExclusion,
    }
    result.byTenderId.set(tender.tenderId, entry)
    const oldPass = oldKeyword !== null && oldExclusion === null
    const newPass = newHit !== null && newExclusion === null
    if (oldPass) result.oldPassed++
    if (newPass) result.newPassed++
    if (newPass && !oldPass) result.gained.push(entry)
    if (oldPass && !newPass) result.lost.push(entry)
    if (triageIds.has(tender.opportunityId)) result.triageCandidates.push(row)
    if (closedNote) result.closed.push(entry)
    if (newExclusion?.startsWith(COMPANY_EXCLUSION_PREFIX)) result.ownExcluded.push(entry)
  }
  return result
}

/** "1395077 | Sistema Integral de Beneficios (SIB) | Banco de Previsión Social | keyword "x" (ítem)". */
export function entryLine(sign: '+' | '-' | '·', entry: ReplayEntry, why: string): string {
  return `  ${sign} ${entry.tenderId} | ${entry.object} | ${entry.organismo} | ${why}`
}

/** Old → new for one watched tender. */
export function watchLine(tenderId: string, entry: ReplayEntry | undefined, triageReason?: string): string {
  if (!entry) return `  ${tenderId}: no está entre los llamados de estos días para esta empresa`
  const old = entry.oldKeyword ? (entry.oldExclusion ? `excluido (${entry.oldExclusion})` : `pasaba ("${entry.oldKeyword}")`) : 'no pasaba'
  const now = entry.newHit
    ? entry.newExclusion
      ? `excluido (${entry.newExclusion})`
      : `pasa por ${entry.newHit}`
    : triageReason
      ? `pasa por triage — ${triageReason}`
      : 'no pasa'
  return `  ${tenderId} (${entry.object}): antes ${old} → ahora ${now}`
}
