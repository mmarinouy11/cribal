import type { CompanyRole, MemberScope, OrgRole, UserRole } from '@prisma/client'

// The single access rule for a company, as a pure function (no Prisma client, no
// session). M1 adds it unwired; M2 routes every company-scoped read and write
// through it.
//
// Rule:
//  - Org OWNER and ADMIN: MANAGE every company of their organization.
//  - Org MEMBER, scope ALL: MANAGE every company of their organization.
//  - Org MEMBER, scope ASSIGNED: MANAGE only the companies assigned to them.
//  - CompanyAccess VIEWER: READ that single company.
//  - Anything else, including a company without an organization: NONE.
//
// Platform staff (User.role = ADMIN) get NOTHING extra here on purpose: the
// platform bypasses stay explicit and separate (e.g. the /admin panel), so an
// org role can never be mistaken for a platform role or vice versa.

export type CompanyAccessLevel = 'MANAGE' | 'READ' | 'NONE'

export interface MembershipFact {
  organizationId: string
  role: OrgRole
  scope: MemberScope
  /** MemberCompany ids; only meaningful for role MEMBER with scope ASSIGNED. */
  assignedCompanyIds: readonly string[]
}

export interface CompanyAccessFact {
  companyId: string
  role: CompanyRole
}

export interface AccessPrincipal {
  /** Platform role. Intentionally ignored by this function (see header). */
  platformRole: UserRole
  memberships: readonly MembershipFact[]
  companyAccesses: readonly CompanyAccessFact[]
}

export interface CompanyRef {
  id: string
  organizationId: string | null
}

const RANK: Record<CompanyAccessLevel, number> = { NONE: 0, READ: 1, MANAGE: 2 }

function strongest(a: CompanyAccessLevel, b: CompanyAccessLevel): CompanyAccessLevel {
  return RANK[a] >= RANK[b] ? a : b
}

function membershipGrants(m: MembershipFact, company: CompanyRef): CompanyAccessLevel {
  if (m.organizationId !== company.organizationId) return 'NONE'
  if (m.role === 'OWNER' || m.role === 'ADMIN') return 'MANAGE' // scope never limits them
  if (m.scope === 'ALL') return 'MANAGE'
  return m.assignedCompanyIds.includes(company.id) ? 'MANAGE' : 'NONE'
}

export function decideCompanyAccess(
  principal: AccessPrincipal,
  company: CompanyRef
): CompanyAccessLevel {
  // Every reachable company belongs to an organization (required from M3).
  if (company.organizationId === null) return 'NONE'

  let level: CompanyAccessLevel = 'NONE'
  for (const m of principal.memberships) level = strongest(level, membershipGrants(m, company))
  if (level === 'MANAGE') return level

  for (const access of principal.companyAccesses) {
    if (access.companyId === company.id && access.role === 'VIEWER') {
      level = strongest(level, 'READ')
    }
  }
  return level
}
