import Anthropic from '@anthropic-ai/sdk'
import { recoverJson } from '@/lib/tender-conditions/normalize'
import { stripClosingMetadata } from '@/lib/tenders/object-text'
import { classifyAiError } from '@/lib/ai/errors'
import { usageCostUsd, type PricedUsage } from '@/lib/ai/pricing'
import type { NormalizedTender } from './normalizer'
import { splitTenderTitle, type TenderMatchData } from './match-text'

// CRIBA2 Part 4: a safety net for the keyword filter. The tenders that passed
// the date filter but matched no keyword (and are not excluded) go, in batches
// of up to 50 compact lines, to a cheap model with the company profile; the
// ones it flags as possibly interesting are promoted into the normal flow
// (stage gate → full AI analysis → score threshold), up to a cap per run. Any
// failure (API, JSON) is logged and the run goes on without triage.

export const TRIAGE_BATCH_SIZE = 50
export const TRIAGE_DESCRIPTION_CHARS = 200
export const TRIAGE_MAX_ITEMS = 5
const REASON_MAX_CHARS = 120

export interface TriageConfig {
  enabled: boolean
  model: string
  maxPromoted: number
}

/** TRIAGE_ENABLED (default true), TRIAGE_MODEL (default claude-haiku-5-5), TRIAGE_MAX_PROMOTED (default 15). */
export function triageConfig(env: Record<string, string | undefined> = process.env): TriageConfig {
  const enabledRaw = (env.TRIAGE_ENABLED ?? '').trim().toLowerCase()
  const max = Number.parseInt(env.TRIAGE_MAX_PROMOTED ?? '', 10)
  return {
    enabled: !['false', '0', 'no', 'off'].includes(enabledRaw),
    model: env.TRIAGE_MODEL?.trim() || 'claude-haiku-5-5',
    maxPromoted: Number.isFinite(max) && max >= 0 ? max : 15,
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
  const items = (data?.itemNames ?? []).slice(0, TRIAGE_MAX_ITEMS)
  const parts = [object, shortDescription].filter(Boolean).join(' — ') || '(sin texto)'
  return `${index}. ${parts}${items.length > 0 ? ` [ítems: ${items.join(' · ')}]` : ''}`
}

export const TRIAGE_SYSTEM = `You pre-screen Uruguayan public procurement calls (ARCE) for one company. A keyword filter already rejected every call in the list; your job is to catch the ones it missed that this company could plausibly bid on (same products or services, synonyms, broader wording, items that match what it sells).

Be inclusive: when in doubt, flag it — a false positive costs little (a later, careful analysis discards it), a missed call is lost for good. Only skip calls clearly outside the company's line of business.

Answer ONLY with JSON, no prose: {"matches":[{"index":<number from the list>,"reason":"<short reason in Spanish, max 12 words>"}]}. Use {"matches":[]} when none fits.`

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

export interface TriagePick {
  /** 0-based position within the batch. */
  position: number
  reason: string
}

/**
 * Read the model's answer: lists start at 1, indexes outside the batch and
 * repeats are dropped. Null when the JSON cannot be recovered. Pure.
 */
export function parseTriageResponse(text: string, batchLength: number): TriagePick[] | null {
  const parsed = recoverJson(text, 'object')
  const raw = parsed && Array.isArray(parsed.matches) ? parsed.matches : (recoverJson(text, 'array') ?? null)
  if (!Array.isArray(raw)) return null
  const seen = new Set<number>()
  const picks: TriagePick[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const record = entry as Record<string, unknown>
    const index = typeof record.index === 'number' ? record.index : Number.parseInt(String(record.index ?? ''), 10)
    if (!Number.isInteger(index) || index < 1 || index > batchLength || seen.has(index)) continue
    seen.add(index)
    const reason = typeof record.reason === 'string' ? record.reason.replace(/\s+/g, ' ').trim() : ''
    picks.push({ position: index - 1, reason: reason.slice(0, REASON_MAX_CHARS) || 'posible interés' })
  }
  return picks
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
// Expected answer per flagged call (~25 tokens) and share of calls flagged.
const OUTPUT_TOKENS_PER_PICK = 25
const EXPECTED_PICK_SHARE = 0.2

/** Estimated tokens and USD of a triage over these candidates, before calling the model. Pure. */
export function estimateTriage(
  company: { companyName: string; description: string | null; capabilities: string[]; relevantKeywords: string[] },
  candidates: TriageCandidate[],
  model: string
): { batches: number; usage: PricedUsage; costUsd: number } {
  let usage = ZERO_USAGE
  let batches = 0
  for (let start = 0; start < candidates.length; start += TRIAGE_BATCH_SIZE) {
    const batch = candidates.slice(start, start + TRIAGE_BATCH_SIZE)
    batches++
    const prompt = buildTriagePrompt(company, batch.map((c, i) => triageLine(i + 1, c)))
    usage = addUsage(usage, {
      inputTokens: Math.ceil((TRIAGE_SYSTEM.length + prompt.length) / CHARS_PER_TOKEN),
      outputTokens: Math.ceil(20 + batch.length * EXPECTED_PICK_SHARE * OUTPUT_TOKENS_PER_PICK),
      cacheWriteTokens: 0,
      cacheReadTokens: 0,
    })
  }
  return { batches, usage, costUsd: usageCostUsd(model, usage) }
}

export interface TriageOutcome {
  /** Promoted into the normal flow (at most maxPromoted), in the model's order. */
  promoted: { candidate: TriageCandidate; reason: string }[]
  /** Flagged by the model but beyond the cap. */
  overCap: { candidate: TriageCandidate; reason: string }[]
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
  const outcome: TriageOutcome = { promoted: [], overCap: [], unchecked: [], batches: 0, failedBatches: 0, usage: ZERO_USAGE, costUsd: 0 }
  if (!config.enabled || candidates.length === 0) return outcome
  const flagged: { candidate: TriageCandidate; reason: string }[] = []
  for (let start = 0; start < candidates.length; start += TRIAGE_BATCH_SIZE) {
    const batch = candidates.slice(start, start + TRIAGE_BATCH_SIZE)
    outcome.batches++
    try {
      const prompt = buildTriagePrompt(company, batch.map((c, i) => triageLine(i + 1, c)))
      const { text: answer, usage } = await call(config.model, TRIAGE_SYSTEM, prompt)
      outcome.usage = addUsage(outcome.usage, usage)
      const picks = parseTriageResponse(answer, batch.length)
      if (!picks) {
        outcome.failedBatches++
        outcome.unchecked.push(...batch)
        console.error(`[CRIBAL][TRIAGE] empresa=${company.companyName} tanda ${outcome.batches}: JSON inválido — se sigue sin triage (${answer.slice(0, 200)})`)
        continue
      }
      for (const pick of picks) flagged.push({ candidate: batch[pick.position], reason: pick.reason })
    } catch (error) {
      outcome.failedBatches++
      outcome.unchecked.push(...batch)
      const classified = classifyAiError(error)
      console.error(`[CRIBAL][TRIAGE] empresa=${company.companyName} tanda ${outcome.batches}: error ${classified.type} — se sigue sin triage (${classified.message})`)
    }
  }
  outcome.costUsd = usageCostUsd(config.model, outcome.usage)
  outcome.promoted = flagged.slice(0, config.maxPromoted)
  outcome.overCap = flagged.slice(config.maxPromoted)
  return outcome
}

/** filterReason for raw_publications. */
export function triagePromotedReason(reason: string): string {
  return `Triage: promovido — ${reason}`
}

/**
 * filterReason of a keyword-rejected tender the triage looked at: "Triage:
 * descartado" (not flagged), with the cap when it was flagged but over it. A
 * tender whose batch failed keeps its keyword reason (the triage did not run).
 */
export function triageRejectedReason(keywordReason: string, status: 'descartado' | 'fuera_del_tope' | 'sin_triage', max: number): string {
  if (status === 'descartado') return 'Triage: descartado'
  if (status === 'fuera_del_tope') return `Triage: descartado — fuera del tope de ${max} por corrida`
  return `${keywordReason} · Triage: no se pudo correr`
}

/** "triage_sent=120 triage_promoted=4 cost_usd=0.0012 (in=9800 out=310 tokens)". */
export function triageLogLine(outcome: TriageOutcome, sent: number): string {
  return `triage_sent=${sent} triage_promoted=${outcome.promoted.length} cost_usd=${outcome.costUsd.toFixed(4)} (in=${outcome.usage.inputTokens} out=${outcome.usage.outputTokens} tokens, tandas=${outcome.batches}, fallidas=${outcome.failedBatches}, fuera_del_tope=${outcome.overCap.length})`
}
