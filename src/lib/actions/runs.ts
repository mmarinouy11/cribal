'use server'

import type { RunStatus } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { getActiveCompanyScope, getRequestContext } from '@/lib/authz/request-context'
import { scopedWhere } from '@/lib/authz/guards'
import { runPipeline } from '@/lib/pipeline'
import { runAction, type ActionResult } from '@/lib/authz/action-result'
import { MANUAL_RUN_KIND } from '@/lib/opportunities/manual-add'

export async function triggerRun(): Promise<ActionResult<{ message: string }>> {
  return runAction(async () => {
    const ctx = await getRequestContext()

    // Running the criba is part of managing the company: the verified active
    // company must be manageable by the caller (never in the admin view).
    const scope = await getActiveCompanyScope(ctx, 'MANAGE_COMPANY')
    const targetCompanyId = scope.companyId

    // Manual runs bypass the cadence check on purpose: call runPipeline directly
    // (not runPipelineAllCompanies). A successful run still updates
    // lastSuccessfulRunAt, which resets the automatic cadence timer.
    // Run in the background — do not await so the action returns immediately.
    runPipeline(targetCompanyId).catch((error) => {
      const message = error instanceof Error ? error.message : String(error)
      console.error(`[CRIBAL][ACTION] Error en pipeline (companyId=${targetCompanyId}): ${message}`)
  })

  return { message: 'Criba iniciada' }
  })
}

export interface LatestRunStatus {
  status: RunStatus
  startedAt: string
  finishedAt: string | null
}

/**
 * Latest run status for the caller's company, used by the manual-run button to
 * report the outcome (e.g. "ARCE no respondió") once the background run finishes.
 */
export async function getLatestRunStatus(): Promise<ActionResult<LatestRunStatus | null>> {
  return runAction(async () => {
    const scope = await getActiveCompanyScope(await getRequestContext(), 'READ')

    const run = await prisma.run.findFirst({
      where: scopedWhere(scope, { kind: { not: MANUAL_RUN_KIND } }),
      orderBy: { startedAt: 'desc' },
      select: { status: true, startedAt: true, finishedAt: true },
  })
  if (!run) return null
  return {
    status: run.status,
    startedAt: run.startedAt.toISOString(),
    finishedAt: run.finishedAt ? run.finishedAt.toISOString() : null,
  }
  })
}
