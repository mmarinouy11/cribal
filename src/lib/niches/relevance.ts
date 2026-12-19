import type { NicheCategory, NicheStatus, Prisma } from '@prisma/client'
import { compileTerms } from '@/lib/text/keyword-match'
import type { NormalizedTender } from '@/lib/pipeline/normalizer'
import { findTermIn, tenderMatchText, type TenderMatchData } from '@/lib/pipeline/match-text'
import {
  estimateTriage,
  runTriage,
  TRIAGE_SYSTEM,
  type TriageCandidate,
  type TriageConfig,
  type TriageModelCall,
} from '@/lib/pipeline/triage'
import type { PricedUsage } from '@/lib/ai/pricing'

// CRIBA2.4 Part 4 / CRIBA2.5: relevance gate for niches. The niche classifier
// (Sonnet, "no seas conservador con adyacente") marked failed tenders on any
// plausible bridge, so a bakery got a niche for student lodging and an HVAC
// company one for CPAP filters and school works. Before a failed tender joins
// (or stays in) a niche it now also has to pass:
//   1. the company's own exclusions (Configuración → Filtros), and
//   2. a cheap-model (Haiku) score ≥ NICHE_MIN_TRIAGE_SCORE (5), with a question
//      that depends on the level:
//      - "Tu especialidad" (NUCLEO): the CRIBA2 triage — could the company bid
//        DIRECTLY for the main object?
//      - "Cercano" (ADYACENTE): adjacency (NICHE_ADJACENCY_SYSTEM) — could it
//        ADD the main object as a new line with reasonable effort, on what it
//        already has? A neighbouring market is by definition something the
//        company does not sell today, so the direct-bid question would drop
//        nearly all of them (CRIBA2.5: notebooks for an electronics chain,
//        printer cartridges for an IT reseller).
// Same batching, parsing and cost accounting as the triage (runTriage). A keyword
// in the title alone never keeps a failure. When the model cannot answer (API /
// JSON failure) the failure is kept: no decision without a verdict.

export const NICHE_MIN_TRIAGE_SCORE = 5

/**
 * The adjacency question for "Cercano" niches. Same answer format as
 * TRIAGE_SYSTEM (parseTriageResponse), so the triage machinery runs it as is.
 */
export const NICHE_ADJACENCY_SYSTEM = `You evaluate failed Uruguayan public procurement calls (ARCE: declared void or with every offer rejected) as possible NEW lines of business for one company. These are things the company does NOT sell today; do not score them down for that.

For EACH call answer one question: «¿Podría esta empresa sumar el objeto principal como una línea nueva con un esfuerzo razonable, apoyándose en lo que ya tiene: mismo tipo de cliente, mismo canal de venta o distribución, mismos proveedores o capacidades técnicas?»
- 8–10: a natural extension — same customers and channel, same suppliers or the same technical skills.
- 5–7: a reasonable stretch with a concrete bridge (name it in the reason).
- 0–4: no real bridge.

Valid bridges (examples):
- Electronics / appliance chain → notebooks.
- Stationery shop → toner and cartridges.
- IT reseller → printing supplies (cartridges, ribbons, drums).
- Air conditioning installer → commercial refrigeration.

NOT bridges (score 0–3):
- A shared word: CPAP filters (medical supply) for an air conditioning installer that sells air filters.
- A service of another trade joined by speculation: student lodging for a bakery "because it serves meals".
- General civil or building works for an installer.
- Medical equipment, unless the company is in that trade.
- Leases or concessions of property, kiosks and beach stands, unless that is the company's business.
Judge the MAIN object of the call, not a side mention.

Answer ONLY with JSON, no prose, with one entry for EVERY call of the list:
{"results":[{"i":<number of the call>,"score":<integer 0-10>,"reason":"<short reason in Spanish, max 12 words>"}]}`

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
  /** NUCLEO → the direct-bid question; ADYACENTE → adjacency. FUERA is never judged. */
  category: Exclude<NicheCategory, 'FUERA'>
  title: string
  description: string | null
  objectDescription: string | null
  organismo: string | null
  tenderItems: Prisma.JsonValue | null
}

/** How a failure was judged, for the dry-run listing. */
export type NicheRelevanceKind = 'especialidad' | 'cercano'

export function relevanceKind(category: FailureForRelevance['category']): NicheRelevanceKind {
  return category === 'NUCLEO' ? 'especialidad' : 'cercano'
}

export interface NicheRelevanceVerdict {
  relevant: boolean
  kind: NicheRelevanceKind
  /** Model score, null when it did not score (exclusion, failure). */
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

const SYSTEM_BY_KIND: Record<NicheRelevanceKind, string> = { especialidad: TRIAGE_SYSTEM, cercano: NICHE_ADJACENCY_SYSTEM }

/** Estimated USD of judging these failures with the model (both questions). Pure. */
export function estimateNicheRelevanceUsd(company: NicheRelevanceCompany, failures: FailureForRelevance[], model: string): number {
  return (['especialidad', 'cercano'] as const).reduce((usd, kind) => {
    const group = failures.filter((f) => relevanceKind(f.category) === kind).map(failureAsCandidate)
    return usd + estimateTriage(company, group, model, SYSTEM_BY_KIND[kind]).costUsd
  }, 0)
}

/** Judge each failure (see the module comment). Never throws. */
export async function assessNicheRelevance(
  company: NicheRelevanceCompany,
  failures: FailureForRelevance[],
  config: TriageConfig,
  call?: TriageModelCall
): Promise<NicheRelevanceOutcome> {
  const outcome: NicheRelevanceOutcome = {
    verdicts: new Map(),
    usage: { inputTokens: 0, outputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0 },
    costUsd: 0,
    failedBatches: 0,
  }
  const exclusions = compileTerms(company.excludedKeywords)
  const toJudge: Record<NicheRelevanceKind, TriageCandidate[]> = { especialidad: [], cercano: [] }
  for (const failure of failures) {
    const kind = relevanceKind(failure.category)
    const candidate = failureAsCandidate(failure)
    const excluded = exclusions.length > 0 ? findTermIn(exclusions, tenderMatchText(candidate.tender, candidate.data)) : null
    if (excluded) {
      outcome.verdicts.set(failure.id, { relevant: false, kind, score: null, reason: `exclusión de la empresa "${excluded.term.term}"` })
    } else {
      toJudge[kind].push(candidate)
    }
  }

  for (const kind of ['especialidad', 'cercano'] as const) {
    const judged = await runTriage(company, toJudge[kind], { ...config, system: SYSTEM_BY_KIND[kind] }, call)
    for (const v of [...judged.promoted, ...judged.overCap]) {
      outcome.verdicts.set(v.candidate.tender.tenderId, { relevant: true, kind, score: v.score, reason: v.reason })
    }
    for (const v of judged.rejected) {
      outcome.verdicts.set(v.candidate.tender.tenderId, { relevant: false, kind, score: v.score, reason: v.reason })
    }
    for (const c of [...judged.unscored, ...judged.unchecked]) {
      outcome.verdicts.set(c.tender.tenderId, { relevant: true, kind, score: null, reason: 'sin veredicto del modelo: se mantiene' })
    }
    outcome.usage = {
      inputTokens: outcome.usage.inputTokens + judged.usage.inputTokens,
      outputTokens: outcome.usage.outputTokens + judged.usage.outputTokens,
      cacheWriteTokens: outcome.usage.cacheWriteTokens + judged.usage.cacheWriteTokens,
      cacheReadTokens: outcome.usage.cacheReadTokens + judged.usage.cacheReadTokens,
    }
    outcome.costUsd += judged.costUsd
    outcome.failedBatches += judged.failedBatches
  }
  return outcome
}

/** "cercano 3: no vende informática" / "especialidad: exclusión …" — one verdict for listings. Pure. */
export function verdictLabel(verdict: NicheRelevanceVerdict): string {
  return `${verdict.kind}${verdict.score === null ? '' : ` ${verdict.score}`}: ${verdict.reason}`
}

/** fitReason of a failure taken out of its niche: "Fuera de rubro (triage 2: …). Antes: …". Pure. */
export function demotedFitReason(verdict: NicheRelevanceVerdict, previous: string | null): string {
  return `Fuera de rubro (${verdictLabel(verdict)}).${previous ? ` Antes: ${previous}` : ''}`.slice(0, 500)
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
      return [{ failureId, reason: verdictLabel(v) }]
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
