'use server'

import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/db/prisma'
import { getRequestContext } from '@/lib/authz/request-context'
import { opportunityScope } from '@/lib/authz/records'
import { scopedWhere, type CompanyScope } from '@/lib/authz/guards'
import { accessErrorMessage } from '@/lib/authz/errors'
import { analyzeMarket } from '@/lib/scraper/market-intelligence'

export interface MarketAnalysisResult {
  success: boolean
  analysisId?: string
  error?: string
}

export async function triggerMarketAnalysis(
  opportunityId: string
): Promise<MarketAnalysisResult> {
  let scope: CompanyScope | null
  try {
    scope = await opportunityScope(await getRequestContext(), opportunityId, 'MANAGE_COMPANY')
  } catch (error) {
    const message = accessErrorMessage(error)
    if (message) return { success: false, error: message }
    throw error
  }
  if (!scope) return { success: false, error: 'No autorizado' }

  const opportunity = await prisma.opportunity.findFirst({
    where: scopedWhere(scope, { id: opportunityId }),
    select: { status: true },
  })
  if (!opportunity) return { success: false, error: 'No autorizado' }

  if (opportunity.status !== 'PROCESANDO' && opportunity.status !== 'PENDIENTE_RESPUESTA') {
    return {
      success: false,
      error: 'El análisis de mercado requiere estado Procesando o Pendiente respuesta',
    }
  }

  try {
    const analysis = await analyzeMarket(scope, opportunityId)
    revalidatePath(`/oportunidades/${opportunityId}`)
    return { success: true, analysisId: analysis.id }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[CRIBAL][MERCADO] Error analizando ${opportunityId}: ${message}`)
    return { success: false, error: 'No se pudo completar el análisis de mercado' }
  }
}
