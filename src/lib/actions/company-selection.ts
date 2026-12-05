'use server'

import { cookies } from 'next/headers'
import { getRequestContext, listAccessibleCompanies } from '@/lib/authz/request-context'
import { ForbiddenError } from '@/lib/authz/errors'
import { ALL_COMPANIES } from '@/lib/authz/context-core'
import { runAction, type ActionResult } from '@/lib/authz/action-result'
import { requirePlatformAdmin } from '@/lib/authz/guards'
import { prisma } from '@/lib/db/prisma'
import {
  ACTIVE_COMPANY_COOKIE,
  ACTIVE_COMPANY_COOKIE_OPTIONS,
  ADMIN_VIEW_COOKIE,
  ADMIN_VIEW_COOKIE_OPTIONS,
} from '@/lib/authz/selection-cookies'

/**
 * Make `companyId` the active company (sidebar selector). Only a company the
 * caller can access is accepted; the cookie is re-verified on every request
 * anyway. Picking one of your own companies also leaves the admin view.
 */
export async function selectCompany(companyId: string): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await getRequestContext()
    const accessible = await listAccessibleCompanies(ctx)
    // "Todas mis empresas" only makes sense (and is only accepted) with 2+ companies.
    const valid =
      companyId === ALL_COMPANIES ? accessible.length >= 2 : accessible.some((c) => c.id === companyId)
    if (!valid) throw new ForbiddenError()

    const jar = cookies()
    jar.set(ACTIVE_COMPANY_COOKIE, companyId, ACTIVE_COMPANY_COOKIE_OPTIONS)
    jar.delete(ADMIN_VIEW_COOKIE)
  })
}

/**
 * Platform staff: view `companyId` read-only ("ver como"). Sets a separate
 * cookie, re-verified on every request (DB role ADMIN + company exists).
 */
export async function enterAdminView(companyId: string): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await getRequestContext()
    requirePlatformAdmin(ctx)
    const company = companyId
      ? await prisma.companyConfig.findUnique({ where: { id: companyId }, select: { id: true } })
      : null
    if (!company) throw new ForbiddenError()
    cookies().set(ADMIN_VIEW_COOKIE, company.id, ADMIN_VIEW_COOKIE_OPTIONS)
  })
}

/** Leave the admin view (clears only the caller's own cookie). */
export async function exitAdminView(): Promise<void> {
  cookies().delete(ADMIN_VIEW_COOKIE)
}
