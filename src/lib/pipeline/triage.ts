import Anthropic from '@anthropic-ai/sdk'
import { z } from 'zod'
import { recoverJson } from '@/lib/tender-conditions/normalize'
import { stripClosingMetadata } from '@/lib/tenders/object-text'
import { classifyAiError } from '@/lib/ai/errors'
import { usageCostUsd, type PricedUsage } from '@/lib/ai/pricing'
import type { NormalizedTender } from './normalizer'
import { splitTenderTitle, type TenderMatchData } from './match-text'

// CRIBA2 Part 4 / CRIBA2.1 Part 1: a safety net for the keyword filter. The
// tenders that passed the date filter but matched no keyword (and are not
// excluded) go, in batches of up to 50 compact lines, to a cheap model with the
// company profile. The model SCORES every line 0–10 ("could the company bid
// directly for the main object?"); only scores ≥ TRIAGE_MIN_SCORE are promoted,
// best first, up to TRIAGE_MAX_PROMOTED per run, into the normal flow (stage
// gate → full AI analysis → score threshold). A reason alone never promotes.
// Any failure (API, JSON) is logged and the run goes on without triage.

export const TRIAGE_BATCH_SIZE = 50
export const TRIAGE_DESCRIPTION_CHARS = 200
export const TRIAGE_MAX_ITEMS = 5
const REASON_MAX_CHARS = 120

export interface TriageConfig {
  enabled: boolean
  model: string
  maxPromoted: number
  /** Lowest score (0–10) that promotes. */
  minScore: number
  /** System prompt; TRIAGE_SYSTEM (direct-bid question) when absent. */
  system?: string
}

function intEnv(raw: string | undefined, fallback: number, max = Number.POSITIVE_INFINITY): number {
  const n = Number.parseInt(raw ?? '', 10)
  return Number.isFinite(n) && n >= 0 && n <= max ? n : fallback
}

/**
 * TRIAGE_ENABLED (default true), TRIAGE_MODEL (default claude-haiku-5-5),
 * TRIAGE_MAX_PROMOTED (default 5), TRIAGE_MIN_SCORE (default 7).
 */
export function triageConfig(env: Record<string, string | undefined> = process.env): TriageConfig {
  const enabledRaw = (env.TRIAGE_ENABLED ?? '').trim().toLowerCase()
  return {
    enabled: !['false', '0', 'no', 'off'].includes(enabledRaw),
    model: env.TRIAGE_MODEL?.trim() || 'claude-haiku-5-5',
    maxPromoted: intEnv(env.TRIAGE_MAX_PROMOTED, 5),
    minScore: intEnv(env.TRIAGE_MIN_SCORE, 7, 10),
  }
}

export interface TriageCandidate {
  tender: NormalizedTender
  data?: TenderMatchData
}

/** "3. Pastas frescas — Adquisición de pastas frescas para… [ítems: Ñoquis · Ravioles]". Pure. */
export function triageLine(index: number, candidate: TriageCandidate): string {
  const { tender, data } = candidate
  const object = splitTenderTitle(tender.title).object || data?.objectDescription?.trim() || ''
  const description = stripClosingMetadata(tender.description).replace(/\s+/g, ' ').trim()
  const shortDescription =
    description.length > TRIAGE_DESCRIPTION_CHARS ? `${description.slice(0, TRIAGE_DESCRIPTION_CHARS)}…` : description
  // Distinct names (a call often repeats one item per lot).
  const seen = new Set<string>()
  const items = (data?.itemNames ?? [])
    .map((name) => name.trim())
    .filter((name) => {
      const key = name.toLowerCase()
      if (!name || seen.has(key)) return false
      seen.add(key)
      return true
    })
    .slice(0, TRIAGE_MAX_ITEMS)
  const parts = [object, shortDescription].filter(Boolean).join(' — ') || '(sin texto)'
  return `${index}. ${parts}${items.length > 0 ? ` [ítems: ${items.join(' · ')}]` : ''}`
}

// Few-shot cases from the 7-day production replay (CRIBA2.1).
export const TRIAGE_SYSTEM = `You pre-screen Uruguayan public procurement calls (ARCE) for one company. A keyword filter already rejected every call in the list; you look for the few it missed.

For EACH call answer one question: could this company bid DIRECTLY for the MAIN object of the call, with what it sells or the service it provides?
- 9–10: the main object is exactly the company's line of business.
- 7–8: the main object clearly falls within its line of business (a synonym, a broader name, or items that are what it sells).
- 5–6: unsure — some relation but not clearly its line. When in doubt, score 5–6.
- 0–4: indirect, speculative or only a shared word ("could include", "possibly", "close to", "uses the same word"), or outside its line of business.
Judge the main object, not a side mention. Never score high because of a single word in common.

Examples:
- Company: software development and IT consulting. Call: "Servicios profesionales [ítems: Desarrollo de software · Mantenimiento de software]" → 9 ("desarrollo de software a medida").
- Company: air conditioning installation and maintenance. Same call → 0 ("software, no climatización").
- Company: software development. Call: "Sistema Integral de Beneficios (SIB) [ítems: Desarrollo de software]" → 9 ("desarrollo de un sistema").
- Company: handicrafts shop (artesanías, regalos). Call: "Huevos frescos" → 0 ("alimentos, no artesanías").
- Company: bakery (panadería, confitería). Call: "Adquisición de Pastas Frescas" → 8 ("elaboración de alimentos frescos de su rubro").
- Company: bicycle shop (bicicletas, repuestos, taller). Call: "Plataforma de aterrizaje para dron" → 0 ("no es bicicleta ni repuesto").

Answer ONLY with JSON, no prose, with one entry for EVERY call of the list:
{"results":[{"i":<number of the call>,"score":<integer 0-10>,"reason":"<short reason in Spanish, max 12 words>"}]}`

export function buildTriagePrompt(
  company: { companyName: string; description: string | null; capabilities: string[]; relevantKeywords: string[] },
  lines: string[]
): string {
  const profile = [
    `Empresa: ${company.companyName}`,
    company.description ? `Descripción: ${company.description}` : '',
    company.capabilities.length > 0 ? `Capacidades: ${company.capabilities.join(', ')}` : '',
    `Keywords: ${company.relevantKeywords.join(', ')}`,
  ].filter(Boolean)
  return [...profile, '', 'Llamados:', ...lines].join('\n')
}

export interface TriageScore {
  /** 0-based position within the batch. */
  position: number
  score: number
  reason: string
}

const TRIAGE_ENTRY = z.object({
  i: z.coerce.number().int(),
  score: z.coerce.number().min(0).max(10),
  reason: z.string().optional(),
})

/**
 * Read the model's answer, validated entry by entry: lists start at 1; entries
 * that fail the schema, indexes outside the batch and repeats are dropped
 * (calls without a valid entry are simply not promoted). Null when no JSON
 * with a results list can be recovered. Pure.
 */
export function parseTriageResponse(text: string, batchLength: number): TriageScore[] | null {
  const parsed = recoverJson(text, 'object')
  const raw = parsed && Array.isArray(parsed.results) ? parsed.results : (recoverJson(text, 'array') ?? null)
  if (!Array.isArray(raw)) return null
  // jsonrepair turns plain prose into a list of strings: not an answer.
  if (raw.length > 0 && !raw.some((entry) => entry !== null && typeof entry === 'object')) return null
  const seen = new Set<number>()
  const scores: TriageScore[] = []
  for (const entry of raw) {
    const result = TRIAGE_ENTRY.safeParse(entry)
    if (!result.success) continue
    const { i, score, reason } = result.data
    if (i < 1 || i > batchLength || seen.has(i)) continue
    seen.add(i)
    const text = (reason ?? '').replace(/\s+/g, ' ').trim().slice(0, REASON_MAX_CHARS)
    scores.push({ position: i - 1, score: Math.round(score), reason: text || 'sin motivo' })
  }
  return scores
}

/** One model call: the prompt in, the text answer and its usage out (throws on API errors). */
export type TriageModelCall = (model: string, system: string, user: string) => Promise<{ text: string; usage: PricedUsage }>

let cachedClient: Anthropic | null = null
const defaultModelCall: TriageModelCall = async (model, system, user) => {
  if (!cachedClient) cachedClient = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
  // A screening call: no thinking, low effort, room for 50 short reasons.
  const response = await cachedClient.messages.create({
    model,
    max_tokens: 4096,
    thinking: { type: 'disabled' },
    output_config: { effort: 'low' },
    system,
    messages: [{ role: 'user', content: user }],
  })
  const u = response.usage
  const cacheWrite = u.cache_creation_input_tokens ?? 0
  const cacheRead = u.cache_read_input_tokens ?? 0
  return {
    text: response.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join(''),
    usage: {
      inputTokens: u.input_tokens + cacheWrite + cacheRead,
      outputTokens: u.output_tokens,
      cacheWriteTokens: cacheWrite,
      cacheReadTokens: cacheRead,
    },
  }
}

const ZERO_USAGE: PricedUsage = { inputTokens: 0, outputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0 }

function addUsage(a: PricedUsage, b: PricedUsage): PricedUsage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
  }
}

// Rough token count for an estimate before calling (Spanish text, ~3.5 chars per token).
const CHARS_PER_TOKEN = 3.5
// Expected answer per call: every line gets {i, score, reason} (~25 tokens).
const OUTPUT_TOKENS_PER_LINE = 25

/** Estimated tokens and USD of a triage over these candidates, before calling the model. Pure. */
export function estimateTriage(
  company: { companyName: string; description: string | null; capabilities: string[]; relevantKeywords: string[] },
  candidates: TriageCandidate[],
  model: string,
  system: string = TRIAGE_SYSTEM
): { batches: number; usage: PricedUsage; costUsd: number } {
  let usage = ZERO_USAGE
  let batches = 0
  for (let start = 0; start < candidates.length; start += TRIAGE_BATCH_SIZE) {
    const batch = candidates.slice(start, start + TRIAGE_BATCH_SIZE)
    batches++
    const prompt = buildTriagePrompt(company, batch.map((c, i) => triageLine(i + 1, c)))
    usage = addUsage(usage, {
      inputTokens: Math.ceil((system.length + prompt.length) / CHARS_PER_TOKEN),
      outputTokens: 20 + batch.length * OUTPUT_TOKENS_PER_LINE,
      cacheWriteTokens: 0,
      cacheReadTokens: 0,
    })
  }
  return { batches, usage, costUsd: usageCostUsd(model, usage) }
}

export interface TriageVerdict {
  candidate: TriageCandidate
  score: number
  reason: string
}

export interface TriageOutcome {
  /** Promoted into the normal flow: score ≥ minScore, best first, at most maxPromoted. */
  promoted: TriageVerdict[]
  /** Score ≥ minScore but beyond the cap. */
  overCap: TriageVerdict[]
  /** Scored below minScore. */
  rejected: TriageVerdict[]
  /** In a batch that answered, but with no valid entry: not promoted. */
  unscored: TriageCandidate[]
  /** Candidates of batches that failed (API or JSON): left as keyword-rejected. */
  unchecked: TriageCandidate[]
  batches: number
  failedBatches: number
  /** Tokens of every model call of this triage (failed ones too). */
  usage: PricedUsage
  costUsd: number
}

/** Run the triage over the candidates. Never throws. */
export async function runTriage(
  company: { companyName: string; description: string | null; capabilities: string[]; relevantKeywords: string[] },
  candidates: TriageCandidate[],
  config: TriageConfig,
  call: TriageModelCall = defaultModelCall
): Promise<TriageOutcome> {
  const outcome: TriageOutcome = {
    promoted: [],
    overCap: [],
    rejected: [],
    unscored: [],
    unchecked: [],
    batches: 0,
    failedBatches: 0,
    usage: ZERO_USAGE,
    costUsd: 0,
  }
  if (!config.enabled || candidates.length === 0) return outcome
  const passing: TriageVerdict[] = []
  for (let start = 0; start < candidates.length; start += TRIAGE_BATCH_SIZE) {
    const batch = candidates.slice(start, start + TRIAGE_BATCH_SIZE)
    outcome.batches++
    try {
      const prompt = buildTriagePrompt(company, batch.map((c, i) => triageLine(i + 1, c)))
      const { text: answer, usage } = await call(config.model, config.system ?? TRIAGE_SYSTEM, prompt)
      outcome.usage = addUsage(outcome.usage, usage)
      const scores = parseTriageResponse(answer, batch.length)
      if (!scores) {
        outcome.failedBatches++
        outcome.unchecked.push(...batch)
        console.error(`[CRIBAL][TRIAGE] empresa=${company.companyName} tanda ${outcome.batches}: JSON inválido — se sigue sin triage (${answer.slice(0, 200)})`)
        continue
      }
      const scored = new Set<number>()
      for (const { position, score, reason } of scores) {
        scored.add(position)
        const verdict = { candidate: batch[position], score, reason }
        if (score >= config.minScore) passing.push(verdict)
        else outcome.rejected.push(verdict)
      }
      outcome.unscored.push(...batch.filter((_, position) => !scored.has(position)))
    } catch (error) {
      outcome.failedBatches++
      outcome.unchecked.push(...batch)
      const classified = classifyAiError(error)
      console.error(`[CRIBAL][TRIAGE] empresa=${company.companyName} tanda ${outcome.batches}: error ${classified.type} — se sigue sin triage (${classified.message})`)
    }
  }
  outcome.costUsd = usageCostUsd(config.model, outcome.usage)
  // Best first; ties keep the list order (sort is stable).
  passing.sort((a, b) => b.score - a.score)
  outcome.promoted = passing.slice(0, config.maxPromoted)
  outcome.overCap = passing.slice(config.maxPromoted)
  return outcome
}

/** filterReason for raw_publications: "Triage: promovido (score 8) — motivo". */
export function triagePromotedReason(verdict: { score: number; reason: string }): string {
  return `Triage: promovido (score ${verdict.score}) — ${verdict.reason}`
}

export type TriageRejection =
  | { kind: 'scored'; score: number; reason: string }
  | { kind: 'over_cap'; score: number; reason: string; max: number }
  | { kind: 'unscored' }
  | { kind: 'failed' }

/**
 * filterReason of a keyword-rejected tender the triage looked at: "Triage:
 * descartado (score N) — motivo", with the cap when it scored high enough but
 * was over it. A tender whose batch failed keeps its keyword reason (the
 * triage did not run).
 */
export function triageRejectedReason(keywordReason: string, rejection: TriageRejection): string {
  switch (rejection.kind) {
    case 'scored':
      return `Triage: descartado (score ${rejection.score}) — ${rejection.reason}`
    case 'over_cap':
      return `Triage: descartado (score ${rejection.score}) — ${rejection.reason} · fuera del tope de ${rejection.max} por corrida`
    case 'unscored':
      return 'Triage: descartado (sin puntaje)'
    case 'failed':
      return `${keywordReason} · Triage: no se pudo correr`
  }
}

/** "triage_sent=120 triage_promoted=4 cost_usd=0.0012 (in=9800 out=310 tokens, …)". */
export function triageLogLine(outcome: TriageOutcome, sent: number): string {
  return `triage_sent=${sent} triage_promoted=${outcome.promoted.length} cost_usd=${outcome.costUsd.toFixed(4)} (in=${outcome.usage.inputTokens} out=${outcome.usage.outputTokens} tokens, tandas=${outcome.batches}, fallidas=${outcome.failedBatches}, fuera_del_tope=${outcome.overCap.length}, sin_puntaje=${outcome.unscored.length})`
}
