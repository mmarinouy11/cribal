import type { CompanyRole, MemberScope, OrgRole, UserRole } from '@prisma/client'
import {
  companyCapabilities,
  decideCompanyAccess,
  type Capability,
  type CompanyAccessFact,
  type CompanyRef,
  type MembershipFact,
} from './decide-access'
import { UnauthorizedError } from './errors'
import { ALL_COMPANIES_ID } from '../company/all-companies'

// Pure core of the request context: no Prisma client, no session, no React. The
// server shell (request-context.ts) loads the inputs; tests call this directly.

/** Who is making the request, as loaded from the database on every request. */
export interface RequestContext {
  userId: string
  /** Platform role (ADMIN = Cribal staff). Never implies org access. */
  platformRole: UserRole
  /**
   * session.user.companyId (the company the user registered with). Only used to
   * order the fallback when no company is selected; never grants anything.
   */
  companyHint: string | null
  memberships: MembershipFact[]
  companyAccesses: CompanyAccessFact[]
  /** Raw selection cookies. UNTRUSTED: always verified by resolveActiveCompany. */
  selection: CompanySelection
}

/** What the browser asked for (httpOnly cookies), before any verification. */
export interface CompanySelection {
  /** The company picked in the sidebar selector. */
  companyId: string | null
  /** Platform-admin read-only "ver como" company. */
  adminViewCompanyId: string | null
}

export const NO_SELECTION: CompanySelection = { companyId: null, adminViewCompanyId: null }

/** The session data the context needs: the user id, plus the company hint. */
export interface SessionIdentity {
  userId: string
  companyHint: string | null
}

/** The user row as loaded from the database (shape of the Prisma select). */
export interface ContextUserRow {
  id: string
  role: UserRole
  memberships: {
    organizationId: string
    role: OrgRole
    scope: MemberScope
    assignedCompanies: { companyId: string }[]
  }[]
  companyAccesses: { companyId: string; role: CompanyRole }[]
}

/**
 * Build the context from the session identity and the freshly loaded user.
 * Throws UnauthorizedError when there is no session or the user was deleted —
 * a stale JWT for a removed user grants nothing.
 */
export function buildRequestContext(
  session: SessionIdentity | null,
  user: ContextUserRow | null,
  selection: CompanySelection = NO_SELECTION
): RequestContext {
  if (!session || !session.userId) throw new UnauthorizedError()
  if (!user || user.id !== session.userId) throw new UnauthorizedError()
  return {
    userId: user.id,
    platformRole: user.role,
    companyHint: session.companyHint,
    memberships: user.memberships.map((m) => ({
      organizationId: m.organizationId,
      role: m.role,
      scope: m.scope,
      assignedCompanyIds: m.assignedCompanies.map((a) => a.companyId),
    })),
    companyAccesses: user.companyAccesses.map((a) => ({ companyId: a.companyId, role: a.role })),
    selection,
  }
}

// ---------------------------------------------------------------------------
// Active company (M3)
// ---------------------------------------------------------------------------

/** A company as listed in the selector. */
export interface CompanyOption extends CompanyRef {
  name: string
}

/** How the active company was reached. */
export type ActiveCompanyMode = 'MEMBER' | 'ADMIN_VIEW'

export interface ActiveCompany {
  companyId: string
  companyName: string
  mode: ActiveCompanyMode
  /** What the caller may do on it. ADMIN_VIEW is always exactly { READ }. */
  capabilities: ReadonlySet<Capability>
  /** The organization's plan is read-only (trial over): capabilities are { READ }. */
  readOnlyPlan?: boolean
}

/**
 * The companies the caller can access (READ or more), in a deterministic order:
 * the session's own company first, then by name, then by id. `candidates` may
 * contain anything (e.g. every company of the caller's orgs): each one is
 * re-checked with decideCompanyAccess.
 */
export function accessibleCompanies(ctx: RequestContext, candidates: readonly CompanyOption[]): CompanyOption[] {
  const seen = new Set<string>()
  const list = candidates.filter((c) => {
    if (seen.has(c.id)) return false
    seen.add(c.id)
    return decideCompanyAccess(ctx, c) !== 'NONE'
  })
  return list.sort((a, b) => {
    const hintA = a.id === ctx.companyHint ? 0 : 1
    const hintB = b.id === ctx.companyHint ? 0 : 1
    if (hintA !== hintB) return hintA - hintB
    const byName = a.name.localeCompare(b.name, 'es')
    if (byName !== 0) return byName
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })
}

/** Selection cookie value for "Todas mis empresas" (2+ accessible companies). */
export const ALL_COMPANIES = ALL_COMPANIES_ID

/**
 * What the dashboard shows: one company, or every company the caller can READ
 * ("Todas mis empresas"). The company list always comes from `accessible`
 * (verified against the DB on every request), never from the client.
 */
export type DashboardScope =
  | { kind: 'single'; companyId: string }
  | { kind: 'all'; companyIds: string[] }

/**
 * Resolve the dashboard scope from the (untrusted) selection cookies:
 *  1. Admin view ("ver como"): always that single company (platform ADMIN only,
 *     company re-loaded from the DB).
 *  2. With 2+ accessible companies: the selected one if it is accessible,
 *     otherwise ("Todas", missing or invalid cookie) all of them.
 *  3. With exactly one: that one. With none: null.
 */
export function resolveDashboardScope(
  ctx: RequestContext,
  accessible: readonly CompanyOption[],
  adminViewCompany: CompanyOption | null
): DashboardScope | null {
  const wanted = ctx.selection.adminViewCompanyId
  if (wanted && ctx.platformRole === 'ADMIN' && adminViewCompany && adminViewCompany.id === wanted) {
    return { kind: 'single', companyId: adminViewCompany.id }
  }
  // Defence in depth: `accessible` is supposed to be verified already.
  const readable = accessible.filter((c) => companyCapabilities(ctx, c).has('READ'))
  if (readable.length === 0) return null
  if (readable.length === 1) return { kind: 'single', companyId: readable[0].id }
  const picked = readable.find((c) => c.id === ctx.selection.companyId)
  return picked ? { kind: 'single', companyId: picked.id } : { kind: 'all', companyIds: readable.map((c) => c.id) }
}

/**
 * The single active company (see resolveDashboardScope): the admin-view company
 * (read-only), or the selected accessible company. Null when the caller can
 * access no company, or when "Todas mis empresas" is the scope.
 */
export function resolveActiveCompany(
  ctx: RequestContext,
  accessible: readonly CompanyOption[],
  adminViewCompany: CompanyOption | null
): ActiveCompany | null {
  const scope = resolveDashboardScope(ctx, accessible, adminViewCompany)
  if (!scope || scope.kind === 'all') return null
  const adminView =
    ctx.platformRole === 'ADMIN' &&
    adminViewCompany !== null &&
    ctx.selection.adminViewCompanyId === adminViewCompany.id &&
    scope.companyId === adminViewCompany.id
  if (adminView) {
    return {
      companyId: adminViewCompany.id,
      companyName: adminViewCompany.name,
      mode: 'ADMIN_VIEW',
      capabilities: new Set<Capability>(['READ']),
    }
  }
  const picked = accessible.find((c) => c.id === scope.companyId)
  if (!picked) return null
  const capabilities = companyCapabilities(ctx, picked)
  return { companyId: picked.id, companyName: picked.name, mode: 'MEMBER', capabilities }
}

/** True when the active company may be worked on (not read-only). */
export function canManageActive(active: ActiveCompany | null): boolean {
  return !!active && active.mode === 'MEMBER' && active.capabilities.has('MANAGE_COMPANY')
}
