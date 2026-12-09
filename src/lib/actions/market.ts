'use server'

import { revalidatePath } from 'next/cache'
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
import { startMarketAnalysis } from '@/lib/scraper/market-intelligence'

const ANALYSABLE = ['PROCESANDO', 'PENDIENTE_RESPUESTA'] as const

/** MANAGE_COMPANY on the opportunity's company (and an active plan, via the guard). */
async function requireManagedOpportunity(opportunityId: string): Promise<CompanyScope> {
  const scope = await opportunityScope(await getRequestContext(), opportunityId, 'MANAGE_COMPANY')
  if (!scope) throw new NotFoundError('No encontramos esa oportunidad.')
  return scope
}

async function start(scope: CompanyScope, opportunityId: string): Promise<{ analysisId: string }> {
  try {
    const analysisId = await startMarketAnalysis(scope, opportunityId)
    revalidatePath(`/oportunidades/${opportunityId}`)
    return { analysisId }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[CRIBAL][MERCADO] Error iniciando el análisis de ${opportunityId}: ${message}`)
    throw new ActionError('FAILED', 'No se pudo iniciar el análisis de mercado')
  }
}

/**
 * Start (or re-run) the per-item market analysis in the background. Returns at
 * once; the Mercado tab shows the progress and refreshes when it finishes.
 */
export async function triggerMarketAnalysis(
  opportunityId: string
): Promise<ActionResult<{ analysisId: string }>> {
  return runAction(async () => {
    const scope = await requireManagedOpportunity(opportunityId)
    const opportunity = await prisma.opportunity.findFirst({
      where: scopedWhere(scope, { id: opportunityId }),
      select: { status: true },
    })
    if (!opportunity) throw new NotFoundError('No encontramos esa oportunidad.')
    if (!(ANALYSABLE as readonly string[]).includes(opportunity.status)) {
      throw new ActionError('INVALID', 'El análisis de mercado requiere estado Procesando o Pendiente respuesta')
    }
    return start(scope, opportunityId)
  })
}

/**
 * "Procesar y analizar mercado" (Mercado tab of a NUEVA opportunity): moves it
 * to PROCESANDO, as the Procesar button does, and starts the analysis.
 */
export async function processAndAnalyzeMarket(
  opportunityId: string
): Promise<ActionResult<{ analysisId: string }>> {
  return runAction(async () => {
    const scope = await requireManagedOpportunity(opportunityId)
    const opportunity = await prisma.opportunity.findFirst({
      where: scopedWhere(scope, { id: opportunityId }),
      select: { status: true },
    })
    if (!opportunity) throw new NotFoundError('No encontramos esa oportunidad.')
    if (opportunity.status === 'NUEVA') {
      if (!canTransition('NUEVA', 'PROCESANDO')) throw new ActionError('INVALID', 'No se puede hacer ese cambio de estado')
      await prisma.opportunity.update({
        where: scopedWhere(scope, { id: opportunityId }),
        data: { status: 'PROCESANDO', outcome: null },
      })
      revalidatePath('/oportunidades')
      revalidatePath('/tablero')
    } else if (!(ANALYSABLE as readonly string[]).includes(opportunity.status)) {
      throw new ActionError('INVALID', 'El análisis de mercado requiere estado Procesando o Pendiente respuesta')
    }
    return start(scope, opportunityId)
  })
}
