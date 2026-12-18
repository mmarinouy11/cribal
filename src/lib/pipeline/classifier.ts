import type Anthropic from '@anthropic-ai/sdk'
import type { CompanyConfig } from '@prisma/client'
import type { NormalizedTender } from './normalizer'
import type { TenderItemsForMatch } from './keywordFilter'
import type { UserExample } from '@/lib/register/validation'
import { batchClassify, type IdentifiedResult } from '@/lib/ai/batch-classify'
import { SUMMARY_MAX_CHARS, truncateSummary } from '@/lib/format'
import { usageCostUsd } from '@/lib/ai/pricing'

export interface ClassificationResult {
  opportunityId: string
  score: number
  // Short Spanish label of what the tender is about (a company capability or a
  // short rubro). Relevance is NOT derived from this — it comes from the score.
  category: string
  summary: string
  recommendedPlay: string
}

export interface ClassificationOutcome {
  results: ClassificationResult[]
  // Opportunity ids that could not be classified (truncated / unparseable), so
  // the caller can mark the run PARTIAL and retry them next time.
  unclassifiedIds: string[]
  /** USD of the model calls (logged by batchClassify). */
  costUsd: number
}

const MODEL = 'claude-sonnet-4-6'
const BATCH_SIZE = 8
const MAX_PARALLEL = 3
const MAX_SUMMARY_CHARS = SUMMARY_MAX_CHARS

/** Opening of the commercial angle of a tender that names a product / brand (CRIBA2.4). */
export function namedProductAngle(product: string): string {
  return `Verificá si sos distribuidor o revendedor autorizado de ${product}.`
}

export const SYSTEM_PROMPT = `You evaluate Uruguayan public procurement tenders (ARCE) to decide whether each one is a real business opportunity for the configured company — whatever its line of business (products or services, any industry).

Use the \`classify_tenders\` tool to return exactly one classification per tender, copying each "opportunityId" exactly from the input.

For each tender:
- "score": integer 0-10 — how well the tender fits what THIS company sells (its capabilities and keywords). 0-4 = not a fit; 5-6 = marginal; 7-8 = relevant; 9-10 = highly relevant. A tender clearly outside the company's capabilities scores low.
- "category": a SHORT label (1-4 words, in Spanish) naming what the tender is about — pick the company capability that best fits when one does, otherwise a short rubro of your own (e.g. "Aire acondicionado", "Mantenimiento edilicio", "Equipamiento médico"). Never "no relevante" and never an IT taxonomy unless the company itself is IT.
- "summary": one short sentence in Spanish, at most ${MAX_SUMMARY_CHARS} characters, explaining the fit.
- "recommendedPlay": concrete commercial angle in Spanish, empty string when the tender is not a fit.
- "namedProduct": when the title or object names a specific product, brand or manufacturer (e.g. "SL Crimewall", "Fortinet", "licencias Microsoft"), that product/brand as written; otherwise an empty string.

Named product, brand or manufacturer: do NOT score the tender down nor treat it as excluded for that reason alone — score it by fit as usual. Mention the named product/brand in "summary", and start "recommendedPlay" with "${namedProductAngle('<producto/marca>')}".

When a tender has an "items" field, its title/description were generic and the real articles being bought are listed there — weigh those items (and their article codes) for the score and category, not just the title.`

const CLASSIFY_TOOL_SCHEMA: Anthropic.Tool.InputSchema = {
  type: 'object',
  properties: {
    classifications: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          opportunityId: { type: 'string' },
          score: { type: 'integer' },
          category: { type: 'string' },
          summary: { type: 'string' },
          recommendedPlay: { type: 'string' },
          namedProduct: { type: 'string' },
        },
        required: ['opportunityId', 'score', 'category', 'summary', 'recommendedPlay', 'namedProduct'],
        additionalProperties: false,
      },
    },
  },
  required: ['classifications'],
  additionalProperties: false,
}

// At most this many item names / codes, and total chars, added to a generic
// tender's prompt entry — enough signal for the AI without bloating the batch.
const MAX_ITEMS_IN_PROMPT = 15
const MAX_ITEMS_CHARS = 600

/** Compact "items" hint for a generic tender: up to 15 names + article codes. */
function buildItemsHint(items: TenderItemsForMatch): string {
  const names = items.itemNames.slice(0, MAX_ITEMS_IN_PROMPT).join(' · ')
  const codes = items.articleCodes.slice(0, MAX_ITEMS_IN_PROMPT)
  const text = codes.length > 0 ? `${names} [códigos: ${codes.join(', ')}]` : names
  return text.slice(0, MAX_ITEMS_CHARS)
}

/** The company fields the classification prompt reads. */
export type ClassifierCompany = Pick<CompanyConfig, 'companyName' | 'capabilities' | 'relevantKeywords' | 'excludedProducts'>

export function buildUserMessage(
  batch: NormalizedTender[],
  company: ClassifierCompany,
  examples: UserExample[],
  itemsByTenderId: Map<string, TenderItemsForMatch> = new Map()
): string {
  const tendersForPrompt = batch.map((tender) => {
    const items = itemsByTenderId.get(tender.tenderId)
    return {
      opportunityId: tender.opportunityId,
      title: tender.title,
      description: tender.description,
      organismo: tender.organismo,
      tenderType: tender.tenderType,
      // Only generic tenders with items carry this; the AI weighs the real object.
      ...(items ? { items: buildItemsHint(items) } : {}),
    }
  })

  // The company's own onboarding marks — follow this criterion for similar tenders.
  const examplesBlock = examples.length
    ? `\nExamples from the company's own criterion (follow it for similar tenders):\n${examples
        .map((e) => `- ${e.relevant ? 'RELEVANT' : 'NOT RELEVANT'}: ${e.object}`)
        .join('\n')}\n`
    : ''

  return `Company: ${company.companyName}
Capabilities: ${company.capabilities.join(', ')}
Relevant keywords: ${company.relevantKeywords.join(', ') || 'none'}
Excluded products: ${company.excludedProducts.join(', ')}
${examplesBlock}
Tenders to evaluate:
${JSON.stringify(tendersForPrompt, null, 2)}`
}

// Classification tokens are not stored: estimate them from the prompt
// (~3.5 characters per token in Spanish) and ~150 output tokens per tender.
const CHARS_PER_TOKEN = 3.5
const OUTPUT_TOKENS_PER_TENDER = 150

/** Estimated USD of classifying these tenders (criba:replay). Pure. */
export function estimateClassificationCostUsd(
  tenders: NormalizedTender[],
  company: ClassifierCompany,
  itemsByTenderId: Map<string, TenderItemsForMatch> = new Map()
): number {
  let usd = 0
  for (let start = 0; start < tenders.length; start += BATCH_SIZE) {
    const batch = tenders.slice(start, start + BATCH_SIZE)
    const chars = SYSTEM_PROMPT.length + buildUserMessage(batch, company, [], itemsByTenderId).length
    usd += usageCostUsd(MODEL, {
      inputTokens: Math.ceil(chars / CHARS_PER_TOKEN),
      outputTokens: batch.length * OUTPUT_TOKENS_PER_TENDER,
      cacheWriteTokens: 0,
      cacheReadTokens: 0,
    })
  }
  return usd
}

/**
 * The commercial angle with the named-product opening (CRIBA2.4): when the model
 * reported a named product/brand and gave an angle that does not already start
 * with the check, prepend it. No angle (not a fit) stays empty.
 */
export function withNamedProductAngle(recommendedPlay: string, namedProduct: string): string {
  const play = recommendedPlay.trim()
  const product = namedProduct.trim()
  if (!product || !play || play.startsWith('Verificá si sos distribuidor o revendedor autorizado')) return play
  return `${namedProductAngle(product)} ${play}`
}

/** Extract per-tender results from the tool input, tolerating partial objects. */
export function extractClassifications(input: unknown): IdentifiedResult<ClassificationResult>[] {
  if (!input || typeof input !== 'object') return []
  const arr = (input as { classifications?: unknown }).classifications
  if (!Array.isArray(arr)) return []

  const out: IdentifiedResult<ClassificationResult>[] = []
  for (const entry of arr) {
    if (!entry || typeof entry !== 'object') continue
    const o = entry as Record<string, unknown>
    const opportunityId = typeof o.opportunityId === 'string' ? o.opportunityId : ''
    if (!opportunityId) continue
    // MAIL1.4: stored whole up to 300 chars (cut at a sentence end / word, never mid-word).
    const summary = typeof o.summary === 'string' ? truncateSummary(o.summary) : ''
    out.push({
      id: opportunityId,
      result: {
        opportunityId,
        score: typeof o.score === 'number' ? Math.max(0, Math.min(10, Math.round(o.score))) : 0,
        category: typeof o.category === 'string' ? o.category.trim() : '',
        summary,
        recommendedPlay: withNamedProductAngle(
          typeof o.recommendedPlay === 'string' ? o.recommendedPlay : '',
          typeof o.namedProduct === 'string' ? o.namedProduct : ''
        ),
      },
    })
  }
  return out
}

/**
 * Classify tenders with Claude using small tool-based batches run in parallel.
 * A fatal AI failure propagates (AiServiceError); truncated or unparseable items
 * come back as `unclassifiedIds` so the run can be marked PARTIAL and retry them.
 */
export async function classifyTenders(
  tenders: NormalizedTender[],
  company: CompanyConfig,
  examples: UserExample[] = [],
  itemsByTenderId: Map<string, TenderItemsForMatch> = new Map()
): Promise<ClassificationOutcome> {
  if (tenders.length === 0) return { results: [], unclassifiedIds: [], costUsd: 0 }

  const system = company.customAiPrompt ? `${SYSTEM_PROMPT}\n\n${company.customAiPrompt}` : SYSTEM_PROMPT

  const { byId, unclassifiedIds, costUsd } = await batchClassify<NormalizedTender, ClassificationResult>({
    context: 'clasificación del pipeline',
    model: MODEL,
    system,
    items: tenders,
    idOf: (tender) => tender.opportunityId,
    buildUserMessage: (batch) => buildUserMessage(batch, company, examples, itemsByTenderId),
    tool: {
      name: 'classify_tenders',
      description: 'Return the relevance classification for every tender in the batch.',
      inputSchema: CLASSIFY_TOOL_SCHEMA,
    },
    extractResults: extractClassifications,
    batchSize: BATCH_SIZE,
    maxParallel: MAX_PARALLEL,
  })

  return { results: [...byId.values()], unclassifiedIds, costUsd: costUsd ?? 0 }
}
