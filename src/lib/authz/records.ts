import { prisma } from '@/lib/db/prisma'
import type { Capability } from './decide-access'
import type { RequestContext } from './context-core'
import { requireCompanyAccess } from './request-context'
import type { CompanyScope } from './guards'

// SERVER-ONLY. Resolve a record's owning company, then authorize the caller on
// THAT company (not on the session's company): ownership comes from the row,
// access from the database. Returns null when the record does not exist; throws
// ForbiddenError when it exists but the caller lacks `capability`.

export async function opportunityScope(
  ctx: RequestContext,
  opportunityId: string,
  capability: Capability
): Promise<CompanyScope | null> {
  if (!opportunityId) return null
  const row = await prisma.opportunity.findUnique({
    where: { id: opportunityId },
    select: { companyId: true },
  })
  return row ? requireCompanyAccess(ctx, row.companyId, capability) : null
}

export async function nicheScope(
  ctx: RequestContext,
  nicheId: string,
  capability: Capability
): Promise<CompanyScope | null> {
  if (!nicheId) return null
  const row = await prisma.niche.findUnique({ where: { id: nicheId }, select: { companyId: true } })
  return row ? requireCompanyAccess(ctx, row.companyId, capability) : null
}

/** The owning company of a record, without authorizing (callers must authorize). */
export async function opportunityOwner(opportunityId: string): Promise<string | null> {
  if (!opportunityId) return null
  const row = await prisma.opportunity.findUnique({
    where: { id: opportunityId },
    select: { companyId: true },
  })
  return row?.companyId ?? null
}

export async function nicheOwner(nicheId: string): Promise<string | null> {
  if (!nicheId) return null
  const row = await prisma.niche.findUnique({ where: { id: nicheId }, select: { companyId: true } })
  return row?.companyId ?? null
}

export async function runOwner(runId: string): Promise<string | null> {
  if (!runId) return null
  const row = await prisma.run.findUnique({ where: { id: runId }, select: { companyId: true } })
  return row?.companyId ?? null
}
