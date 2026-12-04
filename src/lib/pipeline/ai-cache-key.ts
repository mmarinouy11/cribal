import { createHash } from 'crypto'

// Keys for the shared AiAnalysisCache. The cache is global (no companyId
// column), so a result may only be shared when it depends on the input text
// alone. Pure module (no Prisma) so the rule is unit-tested.

/**
 * AI work whose result depends ONLY on the input text (tender object / pliego
 * normalization and summaries) — safe to share across every company. Anything
 * shaped by a company (profile, capabilities, keywords, prompts) must NOT be
 * added here: give it a companyId instead.
 */
export const COMPANY_INDEPENDENT_AI_KINDS: ReadonlySet<string> = new Set(['object', 'pliego'])

/** Stable cache key: sha256 of kind + normalized input. */
export function contentHash(kind: string, input: string): string {
  return createHash('sha256').update(`${kind}\n${input.trim()}`).digest('hex')
}

/**
 * The cache key for an AI result. Company-independent kinds keep the plain
 * content hash (unchanged from before, so existing rows stay valid); every other
 * kind must carry a tenant segment, so company A's result can never be served
 * to company B even for identical input text.
 */
export function aiCacheKey(kind: string, input: string, companyId?: string): string {
  if (COMPANY_INDEPENDENT_AI_KINDS.has(kind)) return contentHash(kind, input)
  if (!companyId) {
    throw new Error(
      `AiAnalysisCache: kind "${kind}" is not company-independent — pass a companyId`
    )
  }
  return contentHash(`${kind}\u0000company:${companyId}`, input)
}
