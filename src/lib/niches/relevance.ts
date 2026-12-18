import type { NicheStatus, Prisma } from '@prisma/client'
import { compileTerms } from '@/lib/text/keyword-match'
import type { NormalizedTender } from '@/lib/pipeline/normalizer'
import { findTermIn, tenderMatchText, type TenderMatchData } from '@/lib/pipeline/match-text'
import {
  estimateTriage,
  runTriage,
  type TriageCandidate,
  type TriageConfig,
  type TriageModelCall,
} from '@/lib/pipeline/triage'
import type { PricedUsage } from '@/lib/ai/pricing'

// CRIBA2.4 Part 4: relevance gate for niches. The niche classifier (Sonnet,
// "no seas conservador con adyacente") marks failed tenders "adyacente"
// ("Cercano") on any plausible bridge, so a bakery got a niche for student
// lodging and an HVAC company one for CPAP filters and school works. Before a
// failed tender joins (or stays in) a niche it now also has to pass:
//   1. the company's own exclusions (Configuración → Filtros), and
//   2. the CRIBA2 triage (Haiku), with the company profile — "could the company
//      bid directly for the MAIN object?", never high for a single shared word
//      ("filtros") — scoring at least NICHE_MIN_TRIAGE_SCORE (5, the triage's
//      "unsure" band, lower than the 7 that promotes a call to the AI: a niche
//      is a neighbouring market, not a call to bid on today).
// A keyword in the title alone never keeps a failure. When the triage cannot
// answer (API / JSON failure) the failure is kept: no decision without a verdict.

export const NICHE_MIN_TRIAGE_SCORE = 5

/** NICHE_RELEVANCE_MIN_SCORE (default 5) and the triage model (TRIAGE_MODEL). */
export function nicheRelevanceConfig(triage: TriageConfig, env: Record<string, string | undefined> = process.env): TriageConfig {
  const raw = Number.parseInt(env.NICHE_RELEVANCE_MIN_SCORE ?? '', 10)
  const minScore = Number.isFinite(raw) && raw >= 0 && raw <= 10 ? raw : NICHE_MIN_TRIAGE_SCORE
  // Every failure is judged on its own: no cap on how many stay.
  return { enabled: true, model: triage.model, minScore, maxPromoted: Number.POSITIVE_INFINITY }
}

export interface NicheRelevanceCompany {
  companyName: string
  description: string | null
  capabilities: string[]
  relevantKeywords: string[]
  excludedKeywords: string[]
}

/** The failed-tender fields the gate reads. */
export interface FailureForRelevance {
  id: string
  title: string
  description: string | null
  objectDescription: string | null
  organismo: string | null
  tenderItems: Prisma.JsonValue | null
}

export interface NicheRelevanceVerdict {
  relevant: boolean
  /** Triage score, null when it did not score (exclusion, failure). */
  score: number | null
  /** Spanish, for the dry-run listing and fitReason. */
  reason: string
}

export interface NicheRelevanceOutcome {
  verdicts: Map<string, NicheRelevanceVerdict>
  usage: PricedUsage
  costUsd: number
  failedBatches: number
}

function itemNames(value: Prisma.JsonValue | null): string[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) =>
    item && typeof item === 'object' && !Array.isArray(item) && typeof item.name === 'string' ? [item.name] : []
  )
}

/** A failed tender as the criba's tender + match data (same text the triage and exclusions read). Pure. */
export function failureAsCandidate(failure: FailureForRelevance): TriageCandidate {
  const tender: NormalizedTender = {
    tenderId: failure.id,
    opportunityId: failure.id,
    title: failure.title,
    description: failure.description ?? '',
    url: '',
    publicationDate: null,
    organismo: failure.organismo ?? '',
    tenderType: '',
    source: 'ARCE',
  }
  const data: TenderMatchData = { itemNames: itemNames(failure.tenderItems), articleCodes: [], objectDescription: failure.objectDescription }
  return { tender, data }
}

/** Estimated USD of judging these failures with the triage model. Pure. */
export function estimateNicheRelevanceUsd(company: NicheRelevanceCompany, failures: FailureForRelevance[], model: string): number {
  return estimateTriage(company, failures.map(failureAsCandidate), model).costUsd
}

/** Judge each failure (see the module comment). Never throws. */
export async function assessNicheRelevance(
  company: NicheRelevanceCompany,
  failures: FailureForRelevance[],
  config: TriageConfig,
  call?: TriageModelCall
): Promise<NicheRelevanceOutcome> {
  const verdicts = new Map<string, NicheRelevanceVerdict>()
  const exclusions = compileTerms(company.excludedKeywords)
  const toTriage: TriageCandidate[] = []
  for (const failure of failures) {
    const candidate = failureAsCandidate(failure)
    const excluded = exclusions.length > 0 ? findTermIn(exclusions, tenderMatchText(candidate.tender, candidate.data)) : null
    if (excluded) {
      verdicts.set(failure.id, { relevant: false, score: null, reason: `exclusión de la empresa "${excluded.term.term}"` })
    } else {
      toTriage.push(candidate)
    }
  }

  const triage = await runTriage(company, toTriage, config, call)
  for (const v of [...triage.promoted, ...triage.overCap]) {
    verdicts.set(v.candidate.tender.tenderId, { relevant: true, score: v.score, reason: v.reason })
  }
  for (const v of triage.rejected) {
    verdicts.set(v.candidate.tender.tenderId, { relevant: false, score: v.score, reason: v.reason })
  }
  for (const c of [...triage.unscored, ...triage.unchecked]) {
    verdicts.set(c.tender.tenderId, { relevant: true, score: null, reason: 'sin veredicto del triage: se mantiene' })
  }
  return { verdicts, usage: triage.usage, costUsd: triage.costUsd, failedBatches: triage.failedBatches }
}

/** fitReason of a failure taken out of its niche: "Fuera de rubro (triage 2: …). Antes: …". Pure. */
export function demotedFitReason(verdict: NicheRelevanceVerdict, previous: string | null): string {
  const why = verdict.score === null ? verdict.reason : `triage ${verdict.score}: ${verdict.reason}`
  return `Fuera de rubro (${why}).${previous ? ` Antes: ${previous}` : ''}`.slice(0, 500)
}

export interface NicheForPlan {
  id: string
  label: string
  status: NicheStatus
  failureIds: string[]
}

export interface NichePlanEntry {
  niche: NicheForPlan
  /** Failure id → why it no longer belongs. */
  reasons: { failureId: string; reason: string }[]
}

export interface NicheArchivePlan {
  /** Every failure of the niche is out of the company's line: archived. */
  archive: NichePlanEntry[]
  /** The user is exploring it: nothing changes (listed only). */
  exploring: NichePlanEntry[]
  /** Some failures leave, the niche stays with the rest. */
  trimmed: NichePlanEntry[]
  /** Failure ids that become FUERA. */
  demotedFailureIds: string[]
}

/**
 * What the gate changes in the company's niches: failures judged not relevant
 * become FUERA; a niche left with none is archived (never deleted) and keeps
 * them linked. A niche the user is exploring is left as it is; one already
 * archived / discarded only gets its failures marked. Pure.
 */
export function planNicheArchival(niches: NicheForPlan[], verdicts: ReadonlyMap<string, NicheRelevanceVerdict>): NicheArchivePlan {
  const plan: NicheArchivePlan = { archive: [], exploring: [], trimmed: [], demotedFailureIds: [] }
  for (const niche of niches) {
    const reasons = niche.failureIds.flatMap((failureId) => {
      const v = verdicts.get(failureId)
      if (!v || v.relevant) return []
      return [{ failureId, reason: v.score === null ? v.reason : `triage ${v.score}: ${v.reason}` }]
    })
    if (reasons.length === 0) continue
    const entry = { niche, reasons }
    if (niche.status === 'EXPLORANDO') {
      plan.exploring.push(entry)
      continue
    }
    plan.demotedFailureIds.push(...reasons.map((r) => r.failureId))
    if (reasons.length < niche.failureIds.length) plan.trimmed.push(entry)
    else if (niche.status === 'NUEVO') plan.archive.push(entry)
  }
  return plan
}
