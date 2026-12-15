import Anthropic from '@anthropic-ai/sdk'
import { recoverJson } from '@/lib/tender-conditions/normalize'
import { stripClosingMetadata } from '@/lib/tenders/object-text'
import { classifyAiError } from '@/lib/ai/errors'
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

Be inclusive but not indiscriminate: flag a call when it could reasonably interest the company; skip clearly unrelated ones. A later, more careful analysis decides.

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

/** One model call: the prompt in, the text answer out (throws on API errors). */
export type TriageModelCall = (model: string, system: string, user: string) => Promise<string>

let cachedClient: Anthropic | null = null
const defaultModelCall: TriageModelCall = async (model, system, user) => {
  if (!cachedClient) cachedClient = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
  const response = await cachedClient.messages.create({
    model,
    max_tokens: 2048,
    system,
    messages: [{ role: 'user', content: user }],
  })
  return response.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('')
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
}

/** Run the triage over the candidates. Never throws. */
export async function runTriage(
  company: { companyName: string; description: string | null; capabilities: string[]; relevantKeywords: string[] },
  candidates: TriageCandidate[],
  config: TriageConfig,
  call: TriageModelCall = defaultModelCall
): Promise<TriageOutcome> {
  const outcome: TriageOutcome = { promoted: [], overCap: [], unchecked: [], batches: 0, failedBatches: 0 }
  if (!config.enabled || candidates.length === 0) return outcome
  const flagged: { candidate: TriageCandidate; reason: string }[] = []
  for (let start = 0; start < candidates.length; start += TRIAGE_BATCH_SIZE) {
    const batch = candidates.slice(start, start + TRIAGE_BATCH_SIZE)
    outcome.batches++
    try {
      const prompt = buildTriagePrompt(company, batch.map((c, i) => triageLine(i + 1, c)))
      const answer = await call(config.model, TRIAGE_SYSTEM, prompt)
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
  outcome.promoted = flagged.slice(0, config.maxPromoted)
  outcome.overCap = flagged.slice(config.maxPromoted)
  return outcome
}

/** filterReason for raw_publications. */
export function triagePromotedReason(reason: string): string {
  return `Triage: promovido — ${reason}`
}

export function triageRejectedReason(keywordReason: string, status: 'no_promovido' | 'fuera_del_tope' | 'sin_triage', max: number): string {
  const suffix =
    status === 'no_promovido'
      ? 'Triage: no promovido'
      : status === 'fuera_del_tope'
        ? `Triage: interesante pero fuera del tope de ${max} por corrida`
        : 'Triage: no se pudo correr'
  return `${keywordReason} · ${suffix}`
}
