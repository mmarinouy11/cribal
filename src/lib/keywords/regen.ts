import Anthropic from '@anthropic-ai/sdk'
import { recoverJson } from '@/lib/tender-conditions/normalize'
import { usageCostUsd, type PricedUsage } from '@/lib/ai/pricing'
import { cleanProposal, EXCLUSION_COUNT, KEYWORD_COUNT, PLIEGO_KEYWORD_RULES, type ProposedKeywords } from './pliego-vocabulary'

// CRIBA2 Part 5: propose a company's keywords and exclusions in pliego
// vocabulary from its profile, keeping the current ones that are still good.
// Used by companies:regen-keywords and by criba:replay --keywords proposed.

/** Same model as the onboarding configuration (actions/config.ts). */
export const REGEN_MODEL = 'claude-sonnet-4-6'

const SYSTEM = `Sos un experto en compras estatales de Uruguay (ARCE / comprasestatales.gub.uy). Proponés las keywords con las que un filtro automático detecta, entre todos los llamados publicados, los que le sirven a una empresa.

${PLIEGO_KEYWORD_RULES}

Te paso las keywords actuales: conservá las que sigan siendo buenas según estas reglas y descartá las que no.

Respondé ÚNICAMENTE con JSON, sin markdown: {"keywords": string[], "exclusions": string[]}`

export interface RegenCompany {
  companyName: string
  description: string | null
  capabilities: string[]
  relevantKeywords: string[]
  excludedKeywords: string[]
}

export function regenUserMessage(company: RegenCompany): string {
  const profile = [
    `Empresa: ${company.companyName}`,
    `Descripción: ${company.description?.trim() || '(sin descripción)'}`,
    company.capabilities.length > 0 ? `Capacidades: ${company.capabilities.join(', ')}` : '',
    `Keywords actuales (${company.relevantKeywords.length}): ${company.relevantKeywords.join(', ') || '(ninguna)'}`,
    `Exclusiones actuales: ${company.excludedKeywords.join(', ') || '(ninguna)'}`,
  ].filter(Boolean)
  const ask = `Proponé entre ${KEYWORD_COUNT.min} y ${KEYWORD_COUNT.max} keywords y entre ${EXCLUSION_COUNT.min} y ${EXCLUSION_COUNT.max} exclusiones.`
  return [...profile, '', ask].join('\n')
}

/** Read the model's answer (jsonrepair-tolerant). Null when nothing usable. Pure. */
export function parseRegenResponse(text: string): ProposedKeywords | null {
  const obj = recoverJson(text, 'object')
  if (!obj) return null
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
  const proposal = cleanProposal({ keywords: list(obj.keywords), exclusions: list(obj.exclusions) })
  return proposal.keywords.length > 0 ? proposal : null
}

export type RegenModelCall = (system: string, user: string) => Promise<{ text: string; usage: PricedUsage }>

let cachedClient: Anthropic | null = null
const defaultCall: RegenModelCall = async (system, user) => {
  if (!cachedClient) cachedClient = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
  const response = await cachedClient.messages.create({
    model: REGEN_MODEL,
    max_tokens: 4096,
    system,
    messages: [{ role: 'user', content: user }],
  })
  const u = response.usage
  const cacheWrite = u.cache_creation_input_tokens ?? 0
  const cacheRead = u.cache_read_input_tokens ?? 0
  return {
    text: response.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join(''),
    usage: { inputTokens: u.input_tokens + cacheWrite + cacheRead, outputTokens: u.output_tokens, cacheWriteTokens: cacheWrite, cacheReadTokens: cacheRead },
  }
}

/** Propose keywords for one company (one retry on an unusable answer). Throws when both fail. */
export async function proposeKeywords(
  company: RegenCompany,
  call: RegenModelCall = defaultCall
): Promise<ProposedKeywords & { costUsd: number }> {
  let costUsd = 0
  for (let attempt = 1; attempt <= 2; attempt++) {
    const { text, usage } = await call(SYSTEM, regenUserMessage(company))
    costUsd += usageCostUsd(REGEN_MODEL, usage)
    const proposal = parseRegenResponse(text)
    if (proposal) return { ...proposal, costUsd }
  }
  throw new Error(`La IA no devolvió keywords utilizables para ${company.companyName}`)
}
