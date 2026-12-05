import { AsyncLocalStorage } from 'node:async_hooks'
import * as React from 'react'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db/prisma'
import { companyCapabilities, type Capability, type CompanyRef } from './decide-access'
import { ForbiddenError, ReadOnlyError, UnauthorizedError } from './errors'
import { getAccessLevel, type AccessLevel } from '../subscriptions/rules'
import {
  authorizeCompany,
  platformAdminViewCompany,
  requireOrgRole,
  type CompanyScope,
} from './guards'
import type { MembershipFact } from './decide-access'
import type { OrgKind, OrgRole, PlanCode, SubscriptionStatus } from '@prisma/client'
import {
  accessibleCompanies,
  buildRequestContext,
  NO_SELECTION,
  resolveActiveCompany,
  resolveDashboardScope,
  type ActiveCompany,
  type CompanyOption,
  type CompanySelection,
  type DashboardScope,
  type RequestContext,
  type SessionIdentity,
} from './context-core'
import { ACTIVE_COMPANY_COOKIE, ADMIN_VIEW_COOKIE } from './selection-cookies'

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

/** The raw selection cookies (none outside a request, e.g. scripts). */
function readSelection(): CompanySelection {
  try {
    const jar = cookies()
    return {
      companyId: jar.get(ACTIVE_COMPANY_COOKIE)?.value || null,
      adminViewCompanyId: jar.get(ADMIN_VIEW_COOKIE)?.value || null,
    }
  } catch {
    return NO_SELECTION
  }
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
  return buildRequestContext(identity, user, readSelection())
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

const companyOptionSelect = { id: true, companyName: true, organizationId: true } as const

function toOption(row: { id: string; companyName: string; organizationId: string }): CompanyOption {
  return { id: row.id, name: row.companyName, organizationId: row.organizationId }
}

/**
 * The access level of an organization's subscription right now (FULL or
 * READ_ONLY). Cached per request. Missing subscription (legacy) → FULL.
 */
export const loadOrgAccessLevel = requestCache(async (organizationId: string): Promise<AccessLevel> => {
  const sub = await prisma.subscription.findUnique({
    where: { organizationId },
    select: { status: true, trialEndsAt: true },
  })
  return getAccessLevel(sub, new Date())
})

/**
 * Every company the caller can access (org companies per role/scope, plus
 * CompanyAccess), verified with decideCompanyAccess, in the selector's order.
 * Cached per request.
 */
export const listAccessibleCompanies = requestCache(
  async (ctx: RequestContext): Promise<CompanyOption[]> => {
    const orgIds = ctx.memberships.map((m) => m.organizationId)
    const accessIds = ctx.companyAccesses.map((a) => a.companyId)
    if (orgIds.length === 0 && accessIds.length === 0) return []
    const rows = await prisma.companyConfig.findMany({
      where: { OR: [{ organizationId: { in: orgIds } }, { id: { in: accessIds } }] },
      select: companyOptionSelect,
    })
    return accessibleCompanies(ctx, rows.map(toOption))
  }
)

/**
 * The active company for this request: the selection cookies, VERIFIED against
 * the database on every request (see resolveActiveCompany). Null when the
 * caller can access no company. Cached per request.
 */
/** The admin "ver como" company row (platform ADMIN only), loaded from the DB. */
const loadAdminViewCompany = requestCache(async (ctx: RequestContext): Promise<CompanyOption | null> => {
  const adminViewId = ctx.platformRole === 'ADMIN' ? ctx.selection.adminViewCompanyId : null
  if (!adminViewId) return null
  const row = await prisma.companyConfig.findUnique({ where: { id: adminViewId }, select: companyOptionSelect })
  return row ? toOption(row) : null
})

export interface ResolvedDashboardScope {
  scope: DashboardScope
  /** The companies in scope, in selector order (verified). */
  companies: CompanyOption[]
}

/**
 * The dashboard scope for this request: one company, or "Todas mis empresas"
 * (every company the caller can READ, verified from the DB on every request).
 * Null when the caller can access no company. Cached per request.
 */
export const getDashboardScope = requestCache(
  async (ctx: RequestContext): Promise<ResolvedDashboardScope | null> => {
    const [accessible, adminRow] = await Promise.all([listAccessibleCompanies(ctx), loadAdminViewCompany(ctx)])
    const scope = resolveDashboardScope(ctx, accessible, adminRow)
    if (!scope) return null
    if (scope.kind === 'all') {
      return { scope, companies: accessible.filter((c) => scope.companyIds.includes(c.id)) }
    }
    const one = accessible.find((c) => c.id === scope.companyId) ?? (adminRow?.id === scope.companyId ? adminRow : null)
    return { scope, companies: one ? [one] : [] }
  }
)

/**
 * UI hint for consolidated lists ("Todas mis empresas"): the ids of `companies`
 * the caller may modify — MANAGE_COMPANY and a plan that is not read-only. Never
 * in the admin "ver como" view. One subscription query for all the orgs. The
 * server actions still authorize each record on their own.
 */
export async function manageableCompanyIds(
  ctx: RequestContext,
  companies: readonly CompanyRef[]
): Promise<Set<string>> {
  if ((await getActiveCompany(ctx))?.mode === 'ADMIN_VIEW') return new Set()
  const managed = companies.filter((c) => companyCapabilities(ctx, c).has('MANAGE_COMPANY'))
  if (managed.length === 0) return new Set()
  const orgIds = [...new Set(managed.map((c) => c.organizationId))]
  const subs = await prisma.subscription.findMany({
    where: { organizationId: { in: orgIds } },
    select: { organizationId: true, status: true, trialEndsAt: true },
  })
  const now = new Date()
  const readOnly = new Set(
    subs.filter((s) => getAccessLevel(s, now) === 'READ_ONLY').map((s) => s.organizationId)
  )
  return new Set(managed.filter((c) => !readOnly.has(c.organizationId)).map((c) => c.id))
}

export const getActiveCompany = requestCache(
  async (ctx: RequestContext): Promise<ActiveCompany | null> => {
    const [accessible, adminRow] = await Promise.all([listAccessibleCompanies(ctx), loadAdminViewCompany(ctx)])
    const active = resolveActiveCompany(ctx, accessible, adminRow)
    if (!active || active.mode !== 'MEMBER') return active
    // A read-only subscription keeps READ only, so the UI hides every mutation.
    const company = accessible.find((c) => c.id === active.companyId)
    if (company && (await loadOrgAccessLevel(company.organizationId)) === 'READ_ONLY') {
      return { ...active, capabilities: new Set(['READ'] as const), readOnlyPlan: true }
    }
    return active
  }
)

/** The verified active company id, or ForbiddenError when there is none. */
export async function getActiveCompanyId(ctx: RequestContext): Promise<string> {
  const active = await getActiveCompany(ctx)
  if (!active) throw new ForbiddenError()
  return active.companyId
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
  const active = await getActiveCompany(ctx)
  if (active?.mode === 'ADMIN_VIEW') {
    // The admin "ver como" mode is read-only everywhere, whatever else the
    // caller holds; it reads only the viewed company (verified in getActiveCompany).
    if (capability !== 'READ') throw new ForbiddenError()
    if (companyId === active.companyId) {
      const scope = platformAdminViewCompany(ctx, companyId)
      if (!scope) throw new ForbiddenError()
      return scope
    }
  }
  const company = companyId ? await loadCompanyRef(companyId) : null
  const scope = authorizeCompany(ctx, company, capability)
  // Writes need an active plan (trial running or activated).
  if (capability !== 'READ' && company && (await loadOrgAccessLevel(company.organizationId)) === 'READ_ONLY') {
    throw new ReadOnlyError()
  }
  return scope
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

/**
 * The verified active company with `capability`, or ForbiddenError. In the
 * admin "ver como" mode only READ is ever granted.
 */
export async function getActiveCompanyScope(
  ctx: RequestContext,
  capability: Capability
): Promise<CompanyScope> {
  const active = await getActiveCompany(ctx)
  if (!active) throw new ForbiddenError()
  return requireCompanyAccess(ctx, active.companyId, capability)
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

/**
 * For detail pages: may the caller see a record owned by `ownerCompanyId`?
 *  - 'ok' with a READ scope on the owner when it is any company the caller can
 *    access (M6). `switchTo` is set when the owner is not the active company in
 *    single-company mode: the page then makes it active silently
 *    (SyncActiveCompany) instead of redirecting. Under "Todas mis empresas" the
 *    selection stays on Todas. `canManage` is for the owner company (role +
 *    plan), since the layout's value is about the active company.
 *  - 'other-company' only in the admin "ver como" view (unchanged M3 behaviour:
 *    the page redirects to its list);
 *  - 'no-access' otherwise ("No tenés acceso").
 */
export type RecordPageAccess =
  | {
      kind: 'ok'
      scope: CompanyScope
      /** The owner company, as the caller's selector lists it (null in admin view). */
      company: CompanyOption | null
      /** Every company the caller can access (for "También en" links). */
      accessible: CompanyOption[]
      /** Show the company badge: the caller has 2+ companies. */
      showCompany: boolean
      canManage: boolean
      switchTo: string | null
    }
  | { kind: 'other-company' }
  | { kind: 'no-access' }

export async function recordPageAccess(
  ctx: RequestContext,
  ownerCompanyId: string
): Promise<RecordPageAccess> {
  const active = await getActiveCompany(ctx)
  const accessible = await listAccessibleCompanies(ctx)
  if (active?.mode === 'ADMIN_VIEW') {
    if (active.companyId === ownerCompanyId) {
      const scope = await getActiveCompanyScope(ctx, 'READ')
      return { kind: 'ok', scope, company: null, accessible: [], showCompany: false, canManage: false, switchTo: null }
    }
    return accessible.some((c) => c.id === ownerCompanyId) ? { kind: 'other-company' } : { kind: 'no-access' }
  }

  const company = accessible.find((c) => c.id === ownerCompanyId)
  if (!company) return { kind: 'no-access' }
  const scope = await tryCompanyAccess(ctx, ownerCompanyId, 'READ')
  if (!scope) return { kind: 'no-access' }
  const dashboard = await getDashboardScope(ctx)
  const switchTo =
    dashboard?.scope.kind === 'single' && dashboard.scope.companyId !== ownerCompanyId ? ownerCompanyId : null
  const canManage = (await manageableCompanyIds(ctx, [company])).has(ownerCompanyId)
  return { kind: 'ok', scope, company, accessible, showCompany: accessible.length >= 2, canManage, switchTo }
}

/**
 * Require OWNER/ADMIN (MANAGE_ORG) on `organizationId`. Never in the
 * read-only admin "ver como" view. Throws ForbiddenError otherwise.
 */
export async function requireOrgManager(
  ctx: RequestContext,
  organizationId: string,
  roles: readonly OrgRole[] = ['OWNER', 'ADMIN']
): Promise<MembershipFact> {
  if ((await getActiveCompany(ctx))?.mode === 'ADMIN_VIEW') throw new ForbiddenError()
  const membership = requireOrgRole(ctx, organizationId, roles)
  if ((await loadOrgAccessLevel(organizationId)) === 'READ_ONLY') throw new ReadOnlyError()
  return membership
}

export interface OrganizationSubscription {
  plan: PlanCode
  status: SubscriptionStatus
  trialEndsAt: Date | null
  courtesy: boolean
}

export interface ActiveOrganization {
  id: string
  name: string
  kind: OrgKind
  /** Null only for legacy data (migration 33 backfills every organization). */
  subscription: OrganizationSubscription | null
  /** The caller's role in it. */
  role: OrgRole
  /** OWNER or ADMIN: may administer it ("Mi organización", add companies). */
  canManage: boolean
}

/**
 * The organization of the active company, when the caller is a member of it
 * (null in the admin view, for a VIEWER, or without an active company).
 */
export const getActiveOrganization = requestCache(
  async (ctx: RequestContext): Promise<ActiveOrganization | null> => {
    const active = await getActiveCompany(ctx)
    let organizationId: string | null = null
    if (active?.mode === 'MEMBER') {
      organizationId = (await loadCompanyRef(active.companyId))?.organizationId ?? null
    } else if (!active) {
      // "Todas mis empresas": the organization the caller administers among the
      // companies in scope (else the first one they belong to).
      const dashboard = await getDashboardScope(ctx)
      const orgIds = (dashboard?.companies ?? []).map((c) => c.organizationId)
      const mine = ctx.memberships.filter((m) => orgIds.includes(m.organizationId))
      organizationId =
        (mine.find((m) => m.role === 'OWNER' || m.role === 'ADMIN') ?? mine[0])?.organizationId ?? null
    }
    if (!organizationId) return null
    const membership = ctx.memberships.find((m) => m.organizationId === organizationId)
    if (!membership) return null
    const company = { organizationId }
    const org = await prisma.organization.findUnique({
      where: { id: company.organizationId },
      select: {
        id: true,
        name: true,
        kind: true,
        subscription: { select: { plan: true, status: true, trialEndsAt: true, courtesy: true } },
      },
    })
    if (!org) return null
    return {
      ...org,
      role: membership.role,
      canManage: membership.role === 'OWNER' || membership.role === 'ADMIN',
    }
  }
)

/** For server components: the context, or a redirect to /login (as before). */
export async function getPageContext(): Promise<RequestContext> {
  try {
    return await getRequestContext()
  } catch (error) {
    if (error instanceof UnauthorizedError) redirect('/login')
    throw error
  }
}
