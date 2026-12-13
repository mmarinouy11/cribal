'use server'

import { revalidatePath } from 'next/cache'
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
import { arceTenderId } from '@/lib/opportunities/closing-evidence'
import { enqueueConditions } from '@/lib/tender-conditions/queue'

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
    // meaningful for CERRADA — is always cleared here. A manual change clears the
    // automatic status origin; reopening a closed one is the user's decision on
    // the result (MANUAL), so the follow-up job never re-applies its outcome.
    const data: Prisma.OpportunityUpdateInput = { status: target, outcome: null, statusSource: null }
    if (from === OpportunityStatus.CERRADA) data.outcomeSource = 'MANUAL'
    if (target === 'NUEVA') {
      data.dismissReason = null
      data.dismissComment = null
      data.dismissedAt = null
    }

    await prisma.opportunity.update({ where: scopedWhere(scope, { id }), data })
    revalidateOpportunity(id)
  })
}

/**
 * Register the result of a bid: CERRADA + outcome, from OFERTADA, or a
 * correction of a closed one (e.g. the automatic result). Always MANUAL: the
 * follow-up job never overwrites it.
 */
export async function registerOutcome(id: string, outcome: OpportunityOutcome): Promise<ActionResult> {
  return runAction(async () => {
    const scope = await requireManagedOpportunity(id)
    const from = await currentStatus(scope, id)
    if (from !== OpportunityStatus.CERRADA && !canTransition(from, OpportunityStatus.CERRADA)) {
      throw new ActionError('INVALID', 'Solo podés registrar el resultado de una oportunidad ofertada')
    }
    await prisma.opportunity.update({
      where: scopedWhere(scope, { id }),
      data: { status: OpportunityStatus.CERRADA, outcome, outcomeSource: 'MANUAL', statusSource: null },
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
        statusSource: null,
        dismissReason: reason || null,
        dismissComment: comment.trim() || null,
        dismissedAt: new Date(),
      },
  })
  revalidateOpportunity(id)
  })
}

/**
 * "Regenerar": force a new extraction of the call's shared pliego conditions,
 * ahead of the queue. The panel polls until it is ready.
 */
export async function regenerateConditions(id: string): Promise<ActionResult> {
  return runAction(async () => {
    const scope = await requireManagedOpportunity(id)
    const opportunity = await prisma.opportunity.findFirst({ where: scopedWhere(scope, { id }) })
    if (!opportunity) throw new NotFoundError('No encontramos esa oportunidad.')
    const queued = await enqueueConditions([arceTenderId(opportunity)], { priority: 'high', force: true })
    if (queued === 0) throw new ActionError('FAILED', 'Las condiciones ya se están generando.')
    revalidatePath(`/oportunidades/${id}`)
  })
}

/** "Reintentar" after a failed extraction: attempts start over, ahead of the queue. */
export async function retryConditions(id: string): Promise<ActionResult> {
  return runAction(async () => {
    const scope = await requireManagedOpportunity(id)
    const opportunity = await prisma.opportunity.findFirst({ where: scopedWhere(scope, { id }) })
    if (!opportunity) throw new NotFoundError('No encontramos esa oportunidad.')
    await enqueueConditions([arceTenderId(opportunity)], { priority: 'high', retry: true })
    revalidatePath(`/oportunidades/${id}`)
  })
}
