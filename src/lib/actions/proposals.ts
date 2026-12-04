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

const OPPORTUNITY_NOT_FOUND = 'No encontramos esa oportunidad.'

const MODEL = 'claude-sonnet-4-6'

const GENERATE_SYSTEM_PROMPT = `Sos un experto en propuestas comerciales para licitaciones del Estado uruguayo.

Generá una propuesta comercial completa y profesional para esta licitación.
La propuesta debe incluir: presentación de la empresa, propuesta de valor específica
para este llamado, descripción de la solución ofrecida, equipo y metodología,
experiencia relevante, y propuesta económica referencial.

Escribí la propuesta en texto plano, sin usar markdown.
No uses asteriscos, numerales, guiones como bullets, ni ningún símbolo de formato.
Para separar secciones usá el nombre de la sección en mayúsculas seguido de dos puntos y salto de línea.
Ejemplo:
RESUMEN EJECUTIVO:
Texto del resumen aquí...

PROPUESTA DE VALOR:
Texto aquí...

Retorná el texto completo como string, listo para incluir en un documento Word.`

const EDIT_SYSTEM_PROMPT = `Sos un asistente especializado en propuestas comerciales para licitaciones.
Tenés acceso al texto actual de la propuesta y al contexto de la licitación.
Cuando el usuario pida un cambio, modificá la propuesta según la instrucción
y retorná:
1. El texto completo de la propuesta actualizada
2. Un mensaje breve explicando qué cambiaste

La propuesta ("updatedProposal") va en texto plano, sin markdown: sin asteriscos,
numerales, guiones como bullets ni símbolos de formato. Para las secciones usá el
título en mayúsculas seguido de dos puntos.

Respondé SOLO con JSON: { "updatedProposal": string, "message": string }`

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

/** Build the shared opportunity + company context block used by both actions. */
async function buildProposalContext(opportunityId: string): Promise<{
  scope: CompanyScope
  context: string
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

  return { scope, context }
}

/** Persist the proposal draft (one per opportunity, company-scoped). */
async function saveFullText(
  opportunityId: string,
  scope: CompanyScope,
  fullText: string
): Promise<void> {
  const existing = await prisma.proposal.findFirst({
    where: scopedWhere(scope, { opportunityId }),
  })
  if (existing) {
    await prisma.proposal.update({ where: scopedWhere(scope, { id: existing.id }), data: { fullText } })
  } else {
    await prisma.proposal.create({ data: { opportunityId, companyId: scope.companyId, fullText } })
  }
}

/**
 * Generate a complete proposal as a single text string (not structured JSON),
 * persist it on the opportunity's proposal draft, and return it. Company-scoped.
 */
export async function generateProposal(opportunityId: string): Promise<ActionResult<string>> {
  return runAction(async () => {
    const { scope, context } = await buildProposalContext(opportunityId)

    const callModel = async (): Promise<string> => {
      try {
        const response = await getClient().messages.create({
          model: MODEL,
          max_tokens: 4096,
          system: GENERATE_SYSTEM_PROMPT,
          messages: [{ role: 'user', content: context }],
        })
        return textFromResponse(response)
      } catch (error) {
        logAiError('generación de propuesta', error)
        throw new ActionError('FAILED', 'No se pudo generar la propuesta. Intentá nuevamente.')
      }
    }

    let fullText = await callModel()
    if (!fullText) fullText = await callModel()
    if (!fullText) throw new ActionError('FAILED', 'La IA no devolvió una propuesta')

    await saveFullText(opportunityId, scope, fullText)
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

    const { scope, context } = await buildProposalContext(opportunityId)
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
          system: EDIT_SYSTEM_PROMPT,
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
