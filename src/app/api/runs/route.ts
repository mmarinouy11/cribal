import { NextResponse } from 'next/server'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { runUnscoped } from '@/lib/db/unscoped'
import {
  getActiveCompanyScope,
  getRequestContext,
  tryCompanyAccess,
} from '@/lib/authz/request-context'
import { isPlatformAdmin, platformAdminViewCompany, scopedWhere } from '@/lib/authz/guards'
import type { RequestContext } from '@/lib/authz/context-core'
import { ForbiddenError, NO_ACCESS_MESSAGE, UnauthorizedError } from '@/lib/authz/errors'
import { runPipeline, runPipelineAllCompanies } from '@/lib/pipeline'
import { isMontevideoWeekday } from '@/lib/schedule'

// The pipeline calls external services (RSS, Claude, Resend), so keep this on
// the Node.js runtime rather than the Edge runtime.
export const runtime = 'nodejs'

interface PostBody {
  companyId?: string
}

/**
 * POST /api/runs — trigger a pipeline run. Two valid callers:
 *  1. Railway cron (Bearer CRON_SECRET) → runs every active company.
 *  2. Authenticated dashboard user → runs their own company (admins: any).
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

  let body: PostBody = {}
  try {
    body = (await request.json()) as PostBody
  } catch {
    body = {}
  }

  // The requested (or verified active) company must be manageable by the
  // caller; platform staff may trigger any company, as before.
  let companyId: string
  try {
    if (body.companyId) {
      const scope = await tryCompanyAccess(ctx, body.companyId, 'MANAGE_COMPANY')
      if (!scope && !isPlatformAdmin(ctx)) throw new ForbiddenError()
      companyId = body.companyId
    } else {
      companyId = (await getActiveCompanyScope(ctx, 'MANAGE_COMPANY')).companyId
    }
  } catch (error) {
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: NO_ACCESS_MESSAGE }, { status: 403 })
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
 * GET /api/runs?companyId=xxx&limit=10 — run history with all counters, ordered
 * by startedAt descending. Regular users only see their own company; admins may
 * pass a companyId to see any company, or omit it to see all.
 */
export async function GET(request: Request): Promise<NextResponse> {
  const ctx = await contextOrNull()
  if (!ctx) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

  const { searchParams } = new URL(request.url)
  const requestedCompanyId = searchParams.get('companyId')
  const limitParam = searchParams.get('limit')
  const limit = limitParam ? Math.max(1, Math.min(100, Number(limitParam))) : 10
  const query = { orderBy: { startedAt: 'desc' as const }, take: limit }

  // Platform staff: one company (read-only view) or, with no companyId, every
  // company — an explicit cross-tenant read.
  if (isPlatformAdmin(ctx)) {
    const adminScope = platformAdminViewCompany(ctx, requestedCompanyId)
    const runs = adminScope
      ? await prisma.run.findMany({ where: scopedWhere(adminScope), ...query })
      : await runUnscoped('platform admin: run history across all companies', () =>
          prisma.run.findMany(query)
        )
    return NextResponse.json({ runs })
  }

  // Everyone else: the verified active company (the parameter is ignored).
  try {
    const scope = await getActiveCompanyScope(ctx, 'READ')
    const where: Prisma.RunWhereInput = scopedWhere(scope)
    const runs = await prisma.run.findMany({ where, ...query })
    return NextResponse.json({ runs })
  } catch (error) {
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: NO_ACCESS_MESSAGE }, { status: 403 })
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
