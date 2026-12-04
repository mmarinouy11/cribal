import type { CompanyRole, MemberScope, OrgRole, UserRole } from '@prisma/client'
import {
  decideCompanyAccess,
  type CompanyAccessFact,
  type CompanyRef,
  type MembershipFact,
} from './decide-access'
import { ForbiddenError, UnauthorizedError } from './errors'

// Pure core of the request context: no Prisma client, no session, no React. The
// server shell (request-context.ts) loads the inputs; tests call this directly.

/** Who is making the request, as loaded from the database on every request. */
export interface RequestContext {
  userId: string
  /** Platform role (ADMIN = Cribal staff). Never implies org access. */
  platformRole: UserRole
  /**
   * session.user.companyId: a HINT for the active company until the M3 selector.
   * Never used without verification (see resolveActiveCompanyId).
   */
  companyHint: string | null
  memberships: MembershipFact[]
  companyAccesses: CompanyAccessFact[]
}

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
  user: ContextUserRow | null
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
  }
}

/**
 * Verify the company hint against the database facts. Returns the company id
 * only when the user has at least READ access to it; otherwise ForbiddenError.
 * `company` is the hinted company as loaded from the DB (null if it is gone).
 */
export function resolveActiveCompanyId(ctx: RequestContext, company: CompanyRef | null): string {
  if (!ctx.companyHint || !company || company.id !== ctx.companyHint) throw new ForbiddenError()
  if (decideCompanyAccess(ctx, company) === 'NONE') throw new ForbiddenError()
  return company.id
}
