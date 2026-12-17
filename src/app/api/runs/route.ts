import { NextResponse } from 'next/server'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { getActiveCompanyScope, getRequestContext } from '@/lib/authz/request-context'
import { scopedWhere } from '@/lib/authz/guards'
import type { RequestContext } from '@/lib/authz/context-core'
import { ForbiddenError, NO_ACCESS_MESSAGE, UnauthorizedError } from '@/lib/authz/errors'
import { runPipeline, runPipelineAllCompanies } from '@/lib/pipeline'
import { isMontevideoWeekday } from '@/lib/schedule'
import { MANUAL_RUN_KIND } from '@/lib/opportunities/manual-add'

// The pipeline calls external services (RSS, Claude, Resend), so keep this on
// the Node.js runtime rather than the Edge runtime.
export const runtime = 'nodejs'

/**
 * POST /api/runs — trigger a pipeline run. Two valid callers:
 *  1. Railway cron (Bearer CRON_SECRET) → runs every active company.
 *  2. Authenticated dashboard user → runs the verified active company (needs
 *     MANAGE_COMPANY; never in the read-only admin view).
 * The pipeline always runs in the background so the request returns fast.
 */
export async function POST(request: Request): Promise<NextResponse> {
  // 1. Cron token.
  const authHeader = request.headers.get('authorization')
  const cronToken = process.env.CRON_SECRET

  if (cronToken && authHeader === `Bearer ${cronToken}`) {
    // The automatic criba only runs on weekdays (Mon–Fri Montevideo). The
    // Monday run still covers the weekend because each company's search window
    // grows from its lastSuccessfulRunAt. This guard makes weekday-only hold in
    // code even if the external cron is ever set to fire on a weekend.
    if (!isMontevideoWeekday()) {
      return NextResponse.json({ message: 'Fin de semana: la criba automática no corre' })
    }
    void runPipelineAllCompanies('cron').catch((error) => {
      const message = error instanceof Error ? error.message : String(error)
      console.error(`[CRIBAL][CRON] Error en pipeline: ${message}`)
    })
    return NextResponse.json({ message: 'Criba iniciada para todas las empresas' })
  }

  // 2. Session.
  const ctx = await contextOrNull()
  if (!ctx) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

  // Always the verified active company (no company id is taken from the request).
  let companyId: string
  try {
    companyId = (await getActiveCompanyScope(ctx, 'MANAGE_COMPANY')).companyId
  } catch (error) {
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message || NO_ACCESS_MESSAGE }, { status: 403 })
    }
    throw error
  }

  void runPipeline(companyId).catch((error) => {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[CRIBAL][API] Error en pipeline (companyId=${companyId}): ${message}`)
  })

  return NextResponse.json({ message: 'Criba iniciada', companyId })
}

/**
 * GET /api/runs?limit=10 — run history of the verified active company with all
 * counters, ordered by startedAt descending (the admin "ver como" company for
 * platform staff in that mode).
 */
export async function GET(request: Request): Promise<NextResponse> {
  const ctx = await contextOrNull()
  if (!ctx) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

  const { searchParams } = new URL(request.url)
  const limitParam = searchParams.get('limit')
  const limit = limitParam ? Math.max(1, Math.min(100, Number(limitParam))) : 10
  const query = { orderBy: { startedAt: 'desc' as const }, take: limit }

  try {
    const scope = await getActiveCompanyScope(ctx, 'READ')
    // The synthetic run that owns manual additions is not an execution.
    const where: Prisma.RunWhereInput = scopedWhere(scope, { kind: { not: MANUAL_RUN_KIND } })
    const runs = await prisma.run.findMany({ where, ...query })
    return NextResponse.json({ runs })
  } catch (error) {
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message || NO_ACCESS_MESSAGE }, { status: 403 })
    }
    throw error
  }
}

/** The request context, or null when there is no (valid) session. */
async function contextOrNull(): Promise<RequestContext | null> {
  try {
    return await getRequestContext()
  } catch (error) {
    if (error instanceof UnauthorizedError) return null
    throw error
  }
}
