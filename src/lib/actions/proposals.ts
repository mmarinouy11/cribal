'use server'

import { revalidatePath } from 'next/cache'
import Anthropic from '@anthropic-ai/sdk'
import { prisma } from '@/lib/db/prisma'
import { getRequestContext } from '@/lib/authz/request-context'
import { opportunityScope } from '@/lib/authz/records'
import { scopedWhere, type CompanyScope } from '@/lib/authz/guards'
import { logAiError } from '@/lib/ai/errors'
import {
  ActionError,
  NotFoundError,
  runAction,
  type ActionResult,
} from '@/lib/authz/action-result'
import { conditionsForPrompt, loadTenderConditions } from '@/lib/tender-conditions/load'
import { trustedValue } from '@/lib/tender-conditions/value-check'
import { usableConditions } from '@/lib/tender-conditions/view'
import type { Requirement } from '@/lib/tender-conditions/schema'
import { AUTO_PREFIX, isAutoCheck } from '@/lib/tender-conditions/remap'
import {
  PROPOSAL_TOOL_NAME,
  PROPOSAL_TOOL_SCHEMA,
  proposalRequirements,
  readProposalTool,
  requirementsPromptBlock,
  verifiedCoverage,
  type CoverageEntry,
} from '@/lib/compliance/coverage'
import { loadOpportunityItems } from '@/lib/opportunities/load-items'
import { loadQuoteLines } from '@/lib/quote/load'
import {
  itemsPromptList,
  proposalEditSystemPrompt,
  proposalSystemPrompt,
  proposalUserMessage,
  quotePromptSummary,
} from '@/lib/proposal/prompt'

const OPPORTUNITY_NOT_FOUND = 'No encontramos esa oportunidad.'

const MODEL = 'claude-sonnet-4-6'

const EDIT_CONTEXT_MESSAGES = 10 // recent turns sent back to Claude for context

let cachedClient: Anthropic | null = null

function getClient(): Anthropic {
  if (!cachedClient) {
    cachedClient = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
  }
  return cachedClient
}

function stripMarkdownFences(text: string): string {
  return text
    .replace(/^\s*```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/i, '')
    .trim()
}

function textFromResponse(response: Anthropic.Message): string {
  return response.content
    .filter((block): block is Anthropic.TextBlock => block.type === 'text')
    .map((block) => block.text)
    .join('')
    .trim()
}

/**
 * Build the shared context used by both actions: opportunity + company, the
 * pliego analysis (the only source about this call's terms) and a summary of
 * "Mi cotización" so the economic section matches the table the Word inserts.
 */
async function buildProposalContext(opportunityId: string): Promise<{
  scope: CompanyScope
  context: string
  hasQuote: boolean
  /** The pliego asks for prices with VAT included (READY conditions, trusted value). */
  vatIncluded: boolean
  /** The IN_PROPOSAL requirements of the pliego the text must cover (READY conditions). */
  requirements: Requirement[]
}> {
  const scope = await opportunityScope(await getRequestContext(), opportunityId, 'MANAGE_COMPANY')
  if (!scope) throw new NotFoundError(OPPORTUNITY_NOT_FOUND)

  const opportunity = await prisma.opportunity.findFirst({
    where: scopedWhere(scope, { id: opportunityId }),
  })
  if (!opportunity) throw new NotFoundError(OPPORTUNITY_NOT_FOUND)

  const company = await prisma.companyConfig.findUnique({
    where: { id: scope.companyId },
    include: { profile: true },
  })
  if (!company) throw new NotFoundError()

  const profile = company.profile

  const context = `Empresa: ${company.companyName}
Razón social: ${profile?.legalName ?? company.companyName}
Descripción: ${profile?.longDescription ?? company.description ?? ''}
Capacidades: ${company.capabilities.join(', ')}
Casos de éxito: ${profile?.caseStudies ?? ''}
Certificaciones: ${profile?.certifications ?? ''}
Diferenciadores: ${profile?.differentiators ?? ''}
Equipo: ${profile?.teamSize ?? ''}
Instrucciones adicionales: ${profile?.proposalTemplate ?? ''}

Licitación:
- Título: ${opportunity.title}
- Organismo: ${opportunity.organismo ?? ''}
- Tipo: ${opportunity.tenderType ?? ''}
- Descripción: ${opportunity.description ?? ''}
- Resumen IA: ${opportunity.summary ?? ''}
- Ángulo comercial sugerido: ${opportunity.recommendedPlay ?? ''}`

  const [quoteLines, items, conditions, shared] = await Promise.all([
    loadQuoteLines(scope, opportunityId),
    loadOpportunityItems(opportunity),
    conditionsForPrompt(opportunity),
    loadTenderConditions(opportunity).catch(() => null),
  ])
  const ready = usableConditions(shared)
  const quoting = ready?.quoting ?? null
  const vatIncluded = trustedValue(quoting?.vatBasis ?? null)?.value === 'CON_IVA'
  const requirements = ready ? proposalRequirements(ready.requirements) : []
  const quoteSummary = quotePromptSummary(quoteLines, items, { vatIncluded })
  return {
    scope,
    context: proposalUserMessage(
      context,
      conditions,
      quoteSummary,
      itemsPromptList(items, quoteLines),
      ready ? requirementsPromptBlock(requirements, quoting) : undefined
    ),
    hasQuote: quoteSummary !== null,
    vatIncluded,
    requirements,
  }
}

/**
 * Persist the proposal draft (one per opportunity, company-scoped). An AI
 * generation also stamps generatedAt, so the Propuesta tab can tell when the
 * quote changed after the text was generated.
 */
async function saveFullText(
  opportunityId: string,
  scope: CompanyScope,
  fullText: string,
  generated = false
): Promise<void> {
  const existing = await prisma.proposal.findFirst({
    where: scopedWhere(scope, { opportunityId }),
  })
  if (existing) {
    await prisma.proposal.update({
      where: scopedWhere(scope, { id: existing.id }),
      data: generated ? { fullText, generatedAt: new Date() } : { fullText },
    })
  } else {
    await prisma.proposal.create({ data: { opportunityId, companyId: scope.companyId, fullText } })
  }
}

/**
 * Keep what the generated text covers: per IN_PROPOSAL requirement, an
 * automatic requirement_checks row (status DONE, note "auto:<excerpt>", no
 * user) that the checklist re-verifies against the current text; uncovered
 * ones lose their automatic row. A person's mark is never overwritten.
 */
async function saveCoverage(
  opportunityId: string,
  scope: CompanyScope,
  requirements: readonly Requirement[],
  covered: ReadonlyMap<string, CoverageEntry>
): Promise<void> {
  const keys = requirements.map((r) => r.key)
  const existing = await prisma.requirementCheck.findMany({
    where: scopedWhere(scope, { opportunityId, requirementKey: { in: keys } }),
    select: { id: true, requirementKey: true, status: true, note: true },
  })
  const auto = existing.filter((r) => isAutoCheck(r, 'IN_PROPOSAL'))
  const manual = new Set(existing.filter((r) => !isAutoCheck(r, 'IN_PROPOSAL')).map((r) => r.requirementKey))
  const stale = auto.filter((r) => !covered.has(r.requirementKey))
  if (stale.length) await prisma.requirementCheck.deleteMany({ where: scopedWhere(scope, { id: { in: stale.map((r) => r.id) } }) })
  for (const [requirementKey, entry] of covered) {
    if (manual.has(requirementKey)) continue
    const data = { status: 'DONE', note: `${AUTO_PREFIX}${entry.excerpt}`, updatedById: null }
    await prisma.requirementCheck.upsert({
      where: { opportunityId_requirementKey: { opportunityId, requirementKey } },
      create: { ...data, companyId: scope.companyId, opportunityId, requirementKey },
      update: data,
    })
  }
  const missing = requirements.filter((r) => !covered.has(r.key)).map((r) => r.title)
  if (missing.length) console.warn(`[CRIBAL][PROPUESTA] ${opportunityId}: no cubre ${missing.length} requisito(s): ${missing.join('; ')}`)
}

/**
 * Generate a complete proposal as a single text string (not structured JSON),
 * persist it on the opportunity's proposal draft, and return it. Company-scoped.
 */
export async function generateProposal(opportunityId: string): Promise<ActionResult<string>> {
  return runAction(async () => {
    const { scope, context, hasQuote, vatIncluded, requirements } = await buildProposalContext(opportunityId)
    const withRequirements = requirements.length > 0

    // With pliego requirements the model answers through a tool: the text plus
    // which requirement it covered where (verified by code below).
    const callModel = async (): Promise<{ text: string; coverage: CoverageEntry[] }> => {
      try {
        const response = await getClient().messages.create({
          model: MODEL,
          max_tokens: withRequirements ? 8000 : 4096,
          system: proposalSystemPrompt(hasQuote, { vatIncluded, requirements: withRequirements }),
          messages: [{ role: 'user', content: context }],
          ...(withRequirements
            ? {
                tools: [
                  {
                    name: PROPOSAL_TOOL_NAME,
                    description: 'Registra la propuesta completa y qué requisitos del pliego cubre, con un fragmento literal.',
                    input_schema: PROPOSAL_TOOL_SCHEMA as unknown as Anthropic.Tool.InputSchema,
                  },
                ],
                tool_choice: { type: 'tool' as const, name: PROPOSAL_TOOL_NAME },
              }
            : {}),
        })
        if (!withRequirements) return { text: textFromResponse(response), coverage: [] }
        const block = response.content.find((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use')
        const read = block ? readProposalTool(block.input) : null
        return read ? { text: read.proposal, coverage: read.coverage } : { text: textFromResponse(response), coverage: [] }
      } catch (error) {
        logAiError('generación de propuesta', error)
        throw new ActionError('FAILED', 'No se pudo generar la propuesta. Intentá nuevamente.')
      }
    }

    let result = await callModel()
    if (!result.text) result = await callModel()
    const fullText = result.text
    if (!fullText) throw new ActionError('FAILED', 'La IA no devolvió una propuesta')

    await saveFullText(opportunityId, scope, fullText, true)
    if (withRequirements) await saveCoverage(opportunityId, scope, requirements, verifiedCoverage(result.coverage, requirements, fullText))
    revalidatePath(`/oportunidades/${opportunityId}`)

    return fullText
  })
}

/** Save a manually edited proposal draft. Company-scoped. */
export async function saveProposal(opportunityId: string, fullText: string): Promise<ActionResult> {
  return runAction(async () => {
    const scope = await opportunityScope(await getRequestContext(), opportunityId, 'MANAGE_COMPANY')
    if (!scope) throw new NotFoundError(OPPORTUNITY_NOT_FOUND)

    await saveFullText(opportunityId, scope, fullText)
    revalidatePath(`/oportunidades/${opportunityId}`)
  })
}

function parseEditResult(text: string): { updatedProposal: string; message: string } {
  const parsed: unknown = JSON.parse(stripMarkdownFences(text))
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('La respuesta de la IA no es un objeto JSON')
  }
  const obj = parsed as Record<string, unknown>
  const updatedProposal = typeof obj.updatedProposal === 'string' ? obj.updatedProposal : ''
  const message = typeof obj.message === 'string' ? obj.message : ''
  if (!updatedProposal) throw new Error('La respuesta no contiene la propuesta actualizada')
  return { updatedProposal, message }
}

/**
 * Edit the proposal via the proposal assistant chat: the model applies the
 * user's instruction to the current proposal text and returns the updated
 * proposal plus a short explanation. Persists the turn to ProposalChat, updates
 * the stored draft, and returns the result. Company-scoped.
 */
export async function editProposalWithChat(
  opportunityId: string,
  currentProposal: string,
  userInstruction: string,
  chatHistory: { role: string; content: string }[]
): Promise<ActionResult<{ updatedProposal: string; assistantMessage: string }>> {
  return runAction(async () => {
    const instruction = userInstruction.trim()
    if (!instruction) throw new ActionError('INVALID', 'La instrucción no puede estar vacía')

    const { scope, context, hasQuote, vatIncluded } = await buildProposalContext(opportunityId)
    const companyId = scope.companyId

    const userMessage = `=== CONTEXTO DE LA LICITACIÓN ===
  ${context}

  === PROPUESTA ACTUAL ===
  ${currentProposal || '(todavía no hay propuesta; generá una desde cero según la instrucción)'}

  === INSTRUCCIÓN DEL USUARIO ===
  ${instruction}`

    // Send recent chat turns for continuity, then the new instruction with full context.
    const recent = chatHistory.slice(-EDIT_CONTEXT_MESSAGES)
    const claudeMessages: Anthropic.MessageParam[] = [
      ...recent.map((m) => ({
        role: (m.role === 'ASSISTANT' || m.role === 'assistant' ? 'assistant' : 'user') as
          | 'user'
          | 'assistant',
        content: m.content,
      })),
      { role: 'user', content: userMessage },
    ]

    const callModel = async (): Promise<string> => {
      try {
        const response = await getClient().messages.create({
          model: MODEL,
          max_tokens: 4096,
          system: proposalEditSystemPrompt(hasQuote, { vatIncluded }),
          messages: claudeMessages,
        })
        return textFromResponse(response)
      } catch (error) {
        logAiError('edición de propuesta', error)
        throw error
      }
    }

    let result: { updatedProposal: string; message: string }
    try {
      try {
        result = parseEditResult(await callModel())
      } catch {
        // Retry once on malformed JSON.
        result = parseEditResult(await callModel())
      }
    } catch {
      throw new ActionError('FAILED', 'No se pudo aplicar el cambio. Intentá nuevamente.')
    }

    // Persist the chat turn (user instruction + assistant explanation).
    const chat = await prisma.proposalChat.upsert({
      where: { opportunityId_companyId: { opportunityId, companyId } },
      create: { opportunityId, companyId },
      update: { updatedAt: new Date() },
  })
  await prisma.proposalChatMessage.create({
    data: { chatId: chat.id, role: 'USER', content: instruction },
  })
  await prisma.proposalChatMessage.create({
    data: { chatId: chat.id, role: 'ASSISTANT', content: result.message },
  })

  // Keep the stored draft in sync with the edited proposal.
  await saveFullText(opportunityId, scope, result.updatedProposal)
  revalidatePath(`/oportunidades/${opportunityId}`)

  return { updatedProposal: result.updatedProposal, assistantMessage: result.message }
  })
}
