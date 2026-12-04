'use server'

import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/db/prisma'
import { getRequestContext } from '@/lib/authz/request-context'
import { opportunityScope } from '@/lib/authz/records'
import { scopedWhere } from '@/lib/authz/guards'
import {
  ActionError,
  NotFoundError,
  runAction,
  type ActionResult,
} from '@/lib/authz/action-result'
import { analyzeMarket } from '@/lib/scraper/market-intelligence'

export async function triggerMarketAnalysis(
  opportunityId: string
): Promise<ActionResult<{ analysisId: string }>> {
  return runAction(async () => {
    const scope = await opportunityScope(await getRequestContext(), opportunityId, 'MANAGE_COMPANY')
    if (!scope) throw new NotFoundError('No encontramos esa oportunidad.')

    const opportunity = await prisma.opportunity.findFirst({
      where: scopedWhere(scope, { id: opportunityId }),
      select: { status: true },
  })
  if (!opportunity) throw new NotFoundError('No encontramos esa oportunidad.')

  if (opportunity.status !== 'PROCESANDO' && opportunity.status !== 'PENDIENTE_RESPUESTA') {
    throw new ActionError(
      'INVALID',
      'El análisis de mercado requiere estado Procesando o Pendiente respuesta'
    )
  }

  try {
    const analysis = await analyzeMarket(scope, opportunityId)
    revalidatePath(`/oportunidades/${opportunityId}`)
    return { analysisId: analysis.id }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[CRIBAL][MERCADO] Error analizando ${opportunityId}: ${message}`)
    throw new ActionError('FAILED', 'No se pudo completar el análisis de mercado')
  }
  })
}
