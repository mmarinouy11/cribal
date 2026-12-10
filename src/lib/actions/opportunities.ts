'use server'

import { revalidatePath } from 'next/cache'
import { characteristicsText } from '@/lib/market/format'
import { loadOpportunityItems } from '@/lib/opportunities/load-items'
import Anthropic from '@anthropic-ai/sdk'
import { OpportunityStatus, OpportunityOutcome, Prisma } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { getRequestContext } from '@/lib/authz/request-context'
import { opportunityScope } from '@/lib/authz/records'
import { scopedWhere, type CompanyScope } from '@/lib/authz/guards'
import {
  ActionError,
  NotFoundError,
  runAction,
  type ActionResult,
} from '@/lib/authz/action-result'
import { canTransition } from '@/lib/opportunities/opportunity-status'
import { logAiError } from '@/lib/ai/errors'
import { extractPliegoText } from '@/lib/pliego/extractor'
import type { TenderItem } from '@/lib/scraper/arce-parser'

const CONDITIONS_MODEL = 'claude-sonnet-4-6'
const CONDITIONS_MAX_PLIEGO_CHARS = 60_000

function stripMarkdownFences(text: string): string {
  return text
    .replace(/^\s*```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/i, '')
    .trim()
}

/**
 * The verified scope of an opportunity the caller may work on (MANAGE_COMPANY
 * on its owning company). Throws when it does not exist or access is missing.
 */
async function requireManagedOpportunity(id: string): Promise<CompanyScope> {
  const ctx = await getRequestContext()
  const scope = await opportunityScope(ctx, id, 'MANAGE_COMPANY')
  if (!scope) throw new NotFoundError('No encontramos esa oportunidad.')
  return scope
}


function revalidateOpportunity(id: string): void {
  revalidatePath('/oportunidades')
  revalidatePath(`/oportunidades/${id}`)
  revalidatePath('/tablero')
}

/** Current stored status of an owned opportunity. */
async function currentStatus(scope: CompanyScope, id: string): Promise<OpportunityStatus> {
  const opp = await prisma.opportunity.findFirst({
    where: scopedWhere(scope, { id }),
    select: { status: true },
  })
  if (!opp) throw new NotFoundError('No encontramos esa oportunidad.')
  return opp.status
}

// Contextual state transitions from the detail page / list action buttons.
const ADVANCE_TARGETS = ['PROCESANDO', 'PENDIENTE_RESPUESTA', 'OFERTADA', 'NUEVA'] as const
type AdvanceTarget = (typeof ADVANCE_TARGETS)[number]

/**
 * Move an opportunity to a new status via a contextual action (procesar, esperar
 * respuesta, marcar ofertada, volver a procesando, reabrir). Validated against the
 * allowed-transition table. Reopening to NUEVA clears the dismissal metadata; any
 * move out of CERRADA clears the outcome. Company-scoped.
 */
export async function advanceOpportunity(id: string, target: AdvanceTarget): Promise<ActionResult> {
  return runAction(async () => {
    const scope = await requireManagedOpportunity(id)
    if (!ADVANCE_TARGETS.includes(target)) throw new ActionError('INVALID', 'Transición inválida')

    const from = await currentStatus(scope, id)
    if (!canTransition(from, target)) {
      throw new ActionError('INVALID', 'No se puede hacer ese cambio de estado')
    }

    // Advance never targets CERRADA (that is registerOutcome), so the outcome — only
    // meaningful for CERRADA — is always cleared here.
    const data: Prisma.OpportunityUpdateInput = { status: target, outcome: null }
    if (target === 'NUEVA') {
      data.dismissReason = null
      data.dismissComment = null
      data.dismissedAt = null
    }

    await prisma.opportunity.update({ where: scopedWhere(scope, { id }), data })
    revalidateOpportunity(id)
  })
}

/** Register the result of a bid: CERRADA + outcome (only from OFERTADA). */
export async function registerOutcome(id: string, outcome: OpportunityOutcome): Promise<ActionResult> {
  return runAction(async () => {
    const scope = await requireManagedOpportunity(id)
    const from = await currentStatus(scope, id)
    if (!canTransition(from, OpportunityStatus.CERRADA)) {
      throw new ActionError('INVALID', 'Solo podés registrar el resultado de una oportunidad ofertada')
    }
    await prisma.opportunity.update({
      where: scopedWhere(scope, { id }),
      data: { status: OpportunityStatus.CERRADA, outcome },
  })
  revalidateOpportunity(id)
  })
}

/** Dismiss (Desestimar) an opportunity with a reason and optional comment. */
export async function dismissOpportunity(
  id: string,
  reason: string,
  comment: string
): Promise<ActionResult> {
  return runAction(async () => {
    const scope = await requireManagedOpportunity(id)
    const from = await currentStatus(scope, id)
    if (!canTransition(from, OpportunityStatus.DESESTIMADA)) {
      throw new ActionError('INVALID', 'No se puede desestimar en este estado')
    }

    await prisma.opportunity.update({
      where: scopedWhere(scope, { id }),
      data: {
        status: OpportunityStatus.DESESTIMADA,
        outcome: null,
        dismissReason: reason || null,
        dismissComment: comment.trim() || null,
        dismissedAt: new Date(),
      },
  })
  revalidateOpportunity(id)
  })
}

const CONDITIONS_SYSTEM_PROMPT = `Analizás pliegos de licitaciones del Estado uruguayo para identificar los requisitos
que debe cumplir una empresa para poder presentar oferta.

Respondé SOLO con un objeto JSON:
{
  "experienciaMinima": string | null,      // años o proyectos similares requeridos
  "certificaciones": string[],             // ISO, CMMI, etc.
  "garantias": string | null,              // garantía de mantenimiento de oferta
  "documentacionRequerida": string[],      // lista de documentos a presentar
  "restricciones": string[],               // exclusiones o incompatibilidades
  "plazoEjecucion": string | null,         // tiempo de entrega o duración del contrato
  "criterioEvaluacion": string | null,     // cómo se evalúan las ofertas (precio, técnica, etc.)
  "resumenGeneral": string                 // 2-3 oraciones resumiendo los requisitos clave
}`

function formatConditionsItems(items: TenderItem[]): string {
  if (items.length === 0) return 'No disponible'
  return items
    .map((i) => {
      const chars = characteristicsText(i.characteristics)
      return `${i.itemNumber}. ${i.name}${chars ? ` — ${chars}` : ''}`
    })
    .join('\n')
}

/**
 * Analyze the tender's submission conditions with Claude and persist the result
 * on the opportunity. Uses the cached pliego text when available (extracting it
 * lazily otherwise); without a pliego it works from the description + items and
 * flags the analysis as partial. Company-scoped.
 */
export async function analyzeConditions(id: string): Promise<ActionResult> {
  return runAction(async () => {
    const scope = await requireManagedOpportunity(id)

    const opportunity = await prisma.opportunity.findFirst({ where: scopedWhere(scope, { id }) })
    if (!opportunity) throw new NotFoundError('No encontramos esa oportunidad.')

    // Use cached pliego text; extract and cache it lazily the first time.
    let pliegoText = opportunity.pliegoText
    if (!pliegoText && opportunity.pliegoUrl) {
      pliegoText = await extractPliegoText(opportunity.pliegoUrl)
      if (pliegoText) {
        await prisma.opportunity.update({ where: scopedWhere(scope, { id }), data: { pliegoText } })
      }
    }

    // Items with their characteristics completed from global_tenders.
    const items = await loadOpportunityItems(opportunity)
    const pliegoSection = pliegoText
      ? `Contenido del pliego:\n${pliegoText.slice(0, CONDITIONS_MAX_PLIEGO_CHARS)}`
      : 'No hay pliego PDF disponible. Basá el análisis en la descripción y los ítems, y aclará en "resumenGeneral" que el análisis es parcial por falta del pliego.'

    const userMessage = `Oportunidad: ${opportunity.title}
  Organismo: ${opportunity.organismo ?? 'No especificado'}
  Descripción: ${opportunity.description ?? 'No disponible'}

  Ítems del llamado:
  ${formatConditionsItems(items)}

  ${pliegoSection}`

    const callModel = async (): Promise<string> => {
      const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
      const response = await client.messages.create({
        model: CONDITIONS_MODEL,
        max_tokens: 1500,
        system: CONDITIONS_SYSTEM_PROMPT,
        messages: [{ role: 'user', content: userMessage }],
      })
      return response.content
        .filter((block): block is Anthropic.TextBlock => block.type === 'text')
        .map((block) => block.text)
        .join('')
    }

    const parse = (text: string): Prisma.InputJsonValue => {
      const parsed: unknown = JSON.parse(stripMarkdownFences(text))
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('La respuesta no es un objeto JSON')
      }
      return parsed as Prisma.InputJsonValue
    }

    let analysis: Prisma.InputJsonValue
    try {
      try {
        analysis = parse(await callModel())
      } catch {
        // Retry once on malformed JSON.
        analysis = parse(await callModel())
      }
    } catch (error) {
      logAiError(`análisis de condiciones del pliego (${id})`, error)
      throw new ActionError('FAILED', 'No se pudo analizar las condiciones. Intentá nuevamente.')
    }

    await prisma.opportunity.update({
      where: scopedWhere(scope, { id }),
      data: { conditionsAnalysis: analysis },
  })
  revalidatePath(`/oportunidades/${id}`)
  })
}
