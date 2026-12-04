import { AsyncLocalStorage } from 'node:async_hooks'
import * as React from 'react'
import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db/prisma'
import type { Capability, CompanyRef } from './decide-access'
import { ForbiddenError, UnauthorizedError } from './errors'
import { authorizeCompany, type CompanyScope } from './guards'
import {
  buildRequestContext,
  resolveActiveCompanyId,
  type RequestContext,
  type SessionIdentity,
} from './context-core'

// SERVER-ONLY. The request context: who is calling, loaded from the database on
// every request. Only the session's user id is trusted from the JWT; role,
// memberships and accesses always come fresh from the DB, so a revoked
// membership or a deleted user takes effect immediately.
//
// Import from server actions, route handlers and server components only — never
// from pipeline/lib code (those run outside a request; see runUnscoped).

// React's per-request cache exists in Next's server runtime; outside it (plain
// Node) fall back to no caching rather than failing at import time.
type CacheFn = <A extends unknown[], R>(fn: (...args: A) => R) => (...args: A) => R
const requestCache: CacheFn =
  typeof (React as { cache?: CacheFn }).cache === 'function'
    ? (React as { cache: CacheFn }).cache
    : (fn) => fn

// Test/script override: run code as a given principal without a session.
const contextOverride = new AsyncLocalStorage<RequestContext>()

/** Run `fn` with a fixed request context (tests, scripts). */
export function withRequestContext<T>(ctx: RequestContext, fn: () => PromiseLike<T>): Promise<T> {
  // Await inside the context (lazy thenables, e.g. Prisma queries, run on .then()).
  return contextOverride.run(ctx, async () => await fn())
}

const loadRequestContext = requestCache(async (): Promise<RequestContext> => {
  const session = await auth()
  const identity: SessionIdentity | null = session?.user?.id
    ? { userId: session.user.id, companyHint: session.user.companyId || null }
    : null
  if (!identity) throw new UnauthorizedError()

  const user = await prisma.user.findUnique({
    where: { id: identity.userId },
    select: {
      id: true,
      role: true,
      memberships: {
        select: {
          organizationId: true,
          role: true,
          scope: true,
          assignedCompanies: { select: { companyId: true } },
        },
      },
      companyAccesses: { select: { companyId: true, role: true } },
    },
  })
  return buildRequestContext(identity, user)
})

/**
 * The caller's context. Throws UnauthorizedError when there is no session or the
 * user no longer exists. Cached per request.
 */
export async function getRequestContext(): Promise<RequestContext> {
  return contextOverride.getStore() ?? loadRequestContext()
}

/** The company's organization, as needed by the access decision. Cached per request. */
export const loadCompanyRef = requestCache(
  async (companyId: string): Promise<CompanyRef | null> =>
    prisma.companyConfig.findUnique({
      where: { id: companyId },
      select: { id: true, organizationId: true },
    })
)

/**
 * The active company (until the M3 selector): the session hint, verified against
 * the database. Throws ForbiddenError when the user has no access to it.
 */
export async function getActiveCompanyId(ctx: RequestContext): Promise<string> {
  const company = ctx.companyHint ? await loadCompanyRef(ctx.companyHint) : null
  return resolveActiveCompanyId(ctx, company)
}

/**
 * Require `capability` on `companyId` and return its verified CompanyScope.
 * Throws ForbiddenError ("No tenés acceso a esta empresa.") otherwise.
 */
export async function requireCompanyAccess(
  ctx: RequestContext,
  companyId: string,
  capability: Capability
): Promise<CompanyScope> {
  const company = companyId ? await loadCompanyRef(companyId) : null
  return authorizeCompany(ctx, company, capability)
}

/** Like requireCompanyAccess, but returns null instead of throwing ForbiddenError. */
export async function tryCompanyAccess(
  ctx: RequestContext,
  companyId: string,
  capability: Capability
): Promise<CompanyScope | null> {
  try {
    return await requireCompanyAccess(ctx, companyId, capability)
  } catch (error) {
    if (error instanceof ForbiddenError) return null
    throw error
  }
}

/** The verified active company (session hint) with `capability`, or ForbiddenError. */
export async function getActiveCompanyScope(
  ctx: RequestContext,
  capability: Capability
): Promise<CompanyScope> {
  return requireCompanyAccess(ctx, await getActiveCompanyId(ctx), capability)
}

/** getActiveCompanyScope, returning null instead of throwing ForbiddenError (pages). */
export async function tryActiveCompanyScope(
  ctx: RequestContext,
  capability: Capability
): Promise<CompanyScope | null> {
  try {
    return await getActiveCompanyScope(ctx, capability)
  } catch (error) {
    if (error instanceof ForbiddenError) return null
    throw error
  }
}

/** For server components: the context, or a redirect to /login (as before). */
export async function getPageContext(): Promise<RequestContext> {
  try {
    return await getRequestContext()
  } catch (error) {
    if (error instanceof UnauthorizedError) redirect('/login')
    throw error
  }
}
