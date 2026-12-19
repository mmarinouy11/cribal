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
  /**
   * NUCLEO → the direct-bid question; ADYACENTE → adjacency. null: a failure
   * this gate took out under CRIBA2.4, whose fitReason did not keep the level —
   * it is asked both (especialidad first, then cercano).
   */
  category: Exclude<NicheCategory, 'FUERA'> | null
  title: string
  description: string | null
  objectDescription: string | null
  organismo: string | null
  tenderItems: Prisma.JsonValue | null
}

/** How a failure was judged, for the dry-run listing. */
export type NicheRelevanceKind = 'especialidad' | 'cercano'

export function relevanceKind(category: Exclude<NicheCategory, 'FUERA'>): NicheRelevanceKind {
  return category === 'NUCLEO' ? 'especialidad' : 'cercano'
}

/** The niche level a kind maps back to. */
export function kindCategory(kind: NicheRelevanceKind): Exclude<NicheCategory, 'FUERA'> {
  return kind === 'especialidad' ? 'NUCLEO' : 'ADYACENTE'
}

export interface NicheRelevanceVerdict {
  relevant: boolean
  /** False when the model gave no answer: the failure stays as it is (neither out nor back). */
  decided: boolean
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
    // A failure of unknown level may be asked both questions.
    const group = failures.filter((f) => f.category === null || relevanceKind(f.category) === kind).map(failureAsCandidate)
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
  const direct: TriageCandidate[] = []
  const adjacency: TriageCandidate[] = []
  const unknownLevel = new Set<string>()
  for (const failure of failures) {
    const candidate = failureAsCandidate(failure)
    const excluded = exclusions.length > 0 ? findTermIn(exclusions, tenderMatchText(candidate.tender, candidate.data)) : null
    if (excluded) {
      const kind = failure.category ? relevanceKind(failure.category) : 'cercano'
      outcome.verdicts.set(failure.id, { relevant: false, decided: true, kind, score: null, reason: `exclusión de la empresa "${excluded.term.term}"` })
    } else if (failure.category === null) {
      unknownLevel.add(failure.id)
      direct.push(candidate)
    } else if (failure.category === 'NUCLEO') {
      direct.push(candidate)
    } else {
      adjacency.push(candidate)
    }
  }

  const absorb = (judged: Awaited<ReturnType<typeof runTriage>>) => {
    outcome.usage = {
      inputTokens: outcome.usage.inputTokens + judged.usage.inputTokens,
      outputTokens: outcome.usage.outputTokens + judged.usage.outputTokens,
      cacheWriteTokens: outcome.usage.cacheWriteTokens + judged.usage.cacheWriteTokens,
      cacheReadTokens: outcome.usage.cacheReadTokens + judged.usage.cacheReadTokens,
    }
    outcome.costUsd += judged.costUsd
    outcome.failedBatches += judged.failedBatches
  }
  const undecided = (kind: NicheRelevanceKind): NicheRelevanceVerdict => ({
    relevant: true,
    decided: false,
    kind,
    score: null,
    reason: 'sin veredicto del modelo: queda como está',
  })

  // 1. Direct-bid question: "Tu especialidad", and the unknown level first.
  const judgedDirect = await runTriage(company, direct, { ...config, system: SYSTEM_BY_KIND.especialidad }, call)
  absorb(judgedDirect)
  const directRejected = new Map<string, { score: number; reason: string }>()
  for (const v of [...judgedDirect.promoted, ...judgedDirect.overCap]) {
    outcome.verdicts.set(v.candidate.tender.tenderId, { relevant: true, decided: true, kind: 'especialidad', score: v.score, reason: v.reason })
  }
  for (const v of judgedDirect.rejected) {
    const id = v.candidate.tender.tenderId
    if (unknownLevel.has(id)) {
      // Not its specialty: it may still be a neighbouring market.
      directRejected.set(id, { score: v.score, reason: v.reason })
      adjacency.push(v.candidate)
    } else {
      outcome.verdicts.set(id, { relevant: false, decided: true, kind: 'especialidad', score: v.score, reason: v.reason })
    }
  }
  for (const c of [...judgedDirect.unscored, ...judgedDirect.unchecked]) outcome.verdicts.set(c.tender.tenderId, undecided('especialidad'))

  // 2. Adjacency question: "Cercano", and the unknown level that is not a specialty.
  const judgedAdjacency = await runTriage(company, adjacency, { ...config, system: SYSTEM_BY_KIND.cercano }, call)
  absorb(judgedAdjacency)
  const withDirect = (id: string, reason: string): string => {
    const d = directRejected.get(id)
    return d ? `${reason} (especialidad ${d.score}: ${d.reason})` : reason
  }
  for (const v of [...judgedAdjacency.promoted, ...judgedAdjacency.overCap]) {
    const id = v.candidate.tender.tenderId
    outcome.verdicts.set(id, { relevant: true, decided: true, kind: 'cercano', score: v.score, reason: withDirect(id, v.reason) })
  }
  for (const v of judgedAdjacency.rejected) {
    const id = v.candidate.tender.tenderId
    outcome.verdicts.set(id, { relevant: false, decided: true, kind: 'cercano', score: v.score, reason: withDirect(id, v.reason) })
  }
  for (const c of [...judgedAdjacency.unscored, ...judgedAdjacency.unchecked]) outcome.verdicts.set(c.tender.tenderId, undecided('cercano'))
  return outcome
}

/** "cercano 3: no vende informática" / "especialidad: exclusión …" — one verdict for listings. Pure. */
export function verdictLabel(verdict: NicheRelevanceVerdict): string {
  return `${verdict.kind}${verdict.score === null ? '' : ` ${verdict.score}`}: ${verdict.reason}`
}

/**
 * Start of every fitReason this gate writes (CRIBA2.4 and later). Only this
 * gate writes it — never the niche classifier nor the user — so it tells the
 * failures the rule took out, which a later version may bring back.
 */
export const DEMOTED_FIT_REASON_PREFIX = 'Fuera de rubro ('

const ANTES = '). Antes: '

/** fitReason of a failure taken out of its niche: "Fuera de rubro (cercano 2: …). Antes: …". Pure. */
export function demotedFitReason(verdict: NicheRelevanceVerdict, previous: string | null): string {
  return `${DEMOTED_FIT_REASON_PREFIX}${verdictLabel(verdict)}).${previous ? ` Antes: ${previous}` : ''}`.slice(0, 500)
}

export function isDemotedFitReason(fitReason: string | null): boolean {
  return fitReason?.startsWith(DEMOTED_FIT_REASON_PREFIX) ?? false
}

/**
 * Read a fitReason this gate wrote: the level it was judged at (null for the
 * CRIBA2.4 "(triage N: …)" and "(exclusión …)" forms, which did not keep it)
 * and the reason it had before. Pure.
 */
export function parseDemotedFitReason(fitReason: string): { category: Exclude<NicheCategory, 'FUERA'> | null; previous: string | null } {
  const body = fitReason.slice(DEMOTED_FIT_REASON_PREFIX.length)
  const level = body.match(/^(especialidad|cercano)\b/)
  const at = fitReason.indexOf(ANTES)
  const previous = at >= 0 ? fitReason.slice(at + ANTES.length).trim() || null : null
  return { category: level ? kindCategory(level[1] as NicheRelevanceKind) : null, previous }
}

// ---------------------------------------------------------------------------
// What a recompute touches (pure)
// ---------------------------------------------------------------------------

/** A failure of the company as the planner sees it. */
export interface GateFailure {
  id: string
  nicheId: string | null
  /**
   * active: NUCLEO / ADYACENTE. demoted: FUERA by this gate (the prefix).
   * other: FUERA for any other reason (the niche classifier).
   */
  state: 'active' | 'demoted' | 'other'
}

export interface NicheForPlan {
  id: string
  label: string
  status: NicheStatus
}

export type UntouchedReason = 'lo estás explorando' | 'lo descartaste' | 'lo archivaste a mano'

export interface NicheGateScope {
  /** Niches the gate never touches, with why. */
  untouched: { niche: NicheForPlan; reason: UntouchedReason }[]
  /** Failures to judge: active or demoted, and not in an untouched niche. */
  evaluateIds: Set<string>
  /** ARCHIVADO niches whose failures this gate took out, every one: the gate archived them. */
  gateArchivedIds: Set<string>
}

/**
 * Which failures a recompute judges. A niche the user is exploring or
 * discarded is never touched, nor an archived one that still has a failure
 * this gate did not take out (the user archived it by hand). An archived niche
 * whose failures are all this gate's is the gate's: it can come back. Pure.
 */
export function nicheGateScope(niches: NicheForPlan[], failures: GateFailure[]): NicheGateScope {
  const linked = new Map<string, GateFailure[]>()
  for (const f of failures) if (f.nicheId) linked.set(f.nicheId, [...(linked.get(f.nicheId) ?? []), f])
  const scope: NicheGateScope = { untouched: [], evaluateIds: new Set(), gateArchivedIds: new Set() }
  const untouchedIds = new Set<string>()
  for (const niche of niches) {
    const own = linked.get(niche.id) ?? []
    let reason: UntouchedReason | null = null
    if (niche.status === 'EXPLORANDO') reason = 'lo estás explorando'
    else if (niche.status === 'DESCARTADO') reason = 'lo descartaste'
    else if (niche.status === 'ARCHIVADO') {
      if (own.length > 0 && own.every((f) => f.state === 'demoted')) scope.gateArchivedIds.add(niche.id)
      else reason = 'lo archivaste a mano'
    }
    if (reason) {
      untouchedIds.add(niche.id)
      if (own.length > 0) scope.untouched.push({ niche, reason })
    }
  }
  for (const f of failures) {
    if (f.state !== 'other' && !(f.nicheId && untouchedIds.has(f.nicheId))) scope.evaluateIds.add(f.id)
  }
  return scope
}

export interface NichePlanEntry {
  niche: NicheForPlan
  /** Failures of the niche the change is about, with the verdict. */
  reasons: { failureId: string; reason: string }[]
  /** Failures linked to the niche. */
  total: number
}

export interface NicheGatePlan {
  /** Active failures out of the company's line: become FUERA. */
  demote: { failureId: string; verdict: NicheRelevanceVerdict }[]
  /** Failures this gate took out that now pass: back at the level they passed. */
  restore: { failureId: string; category: Exclude<NicheCategory, 'FUERA'>; verdict: NicheRelevanceVerdict }[]
  /** NUEVO niches left with no active failure: archived (never deleted). */
  archive: NichePlanEntry[]
  /** NUEVO niches that lose some failures and keep the rest. */
  trimmed: NichePlanEntry[]
  /** Niches the gate archived that get failures back: NUEVO again. */
  reopen: NichePlanEntry[]
}

/** What the recompute changes, from the scope and the verdicts. Undecided verdicts change nothing. Pure. */
export function planNicheGate(
  niches: NicheForPlan[],
  failures: GateFailure[],
  scope: NicheGateScope,
  verdicts: ReadonlyMap<string, NicheRelevanceVerdict>
): NicheGatePlan {
  const plan: NicheGatePlan = { demote: [], restore: [], archive: [], trimmed: [], reopen: [] }
  for (const f of failures) {
    if (!scope.evaluateIds.has(f.id)) continue
    const v = verdicts.get(f.id)
    if (!v?.decided) continue
    if (f.state === 'active' && !v.relevant) plan.demote.push({ failureId: f.id, verdict: v })
    if (f.state === 'demoted' && v.relevant) plan.restore.push({ failureId: f.id, category: kindCategory(v.kind), verdict: v })
  }
  const demoted = new Map(plan.demote.map((d) => [d.failureId, d.verdict]))
  const restored = new Map(plan.restore.map((r) => [r.failureId, r.verdict]))
  for (const niche of niches) {
    const own = failures.filter((f) => f.nicheId === niche.id)
    if (niche.status === 'NUEVO') {
      const active = own.filter((f) => f.state === 'active')
      const leaving = active.filter((f) => demoted.has(f.id))
      if (leaving.length === 0) continue
      const entry = { niche, total: own.length, reasons: leaving.map((f) => ({ failureId: f.id, reason: verdictLabel(demoted.get(f.id) as NicheRelevanceVerdict) })) }
      if (leaving.length === active.length) plan.archive.push(entry)
      else plan.trimmed.push(entry)
    } else if (scope.gateArchivedIds.has(niche.id)) {
      const back = own.filter((f) => restored.has(f.id))
      if (back.length === 0) continue
      plan.reopen.push({ niche, total: own.length, reasons: back.map((f) => ({ failureId: f.id, reason: verdictLabel(restored.get(f.id) as NicheRelevanceVerdict) })) })
    }
  }
  return plan
}
