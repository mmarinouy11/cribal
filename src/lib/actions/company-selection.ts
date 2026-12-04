'use server'

import { cookies } from 'next/headers'
import { getRequestContext, listAccessibleCompanies } from '@/lib/authz/request-context'
import { ForbiddenError } from '@/lib/authz/errors'
import {
  ACTIVE_COMPANY_COOKIE,
  ACTIVE_COMPANY_COOKIE_OPTIONS,
  ADMIN_VIEW_COOKIE,
} from '@/lib/authz/selection-cookies'

/**
 * Make `companyId` the active company (sidebar selector). Only a company the
 * caller can access is accepted; the cookie is re-verified on every request
 * anyway. Picking one of your own companies also leaves the admin view.
 */
export async function selectCompany(companyId: string): Promise<void> {
  const ctx = await getRequestContext()
  const accessible = await listAccessibleCompanies(ctx)
  if (!accessible.some((c) => c.id === companyId)) throw new ForbiddenError()

  const jar = cookies()
  jar.set(ACTIVE_COMPANY_COOKIE, companyId, ACTIVE_COMPANY_COOKIE_OPTIONS)
  jar.delete(ADMIN_VIEW_COOKIE)
}
