// Pure planning + verification for the organizations backfill (M1). No Prisma
// import, so it can be unit-tested; scripts/backfill-organizations.ts does the I/O.
//
// Rule: every CompanyConfig without an organization gets its own EMPRESA
// organization (named after the company), and every User whose companyId is that
// company gets an OWNER membership with scope ALL in it. Platform ADMIN users are
// treated like anyone else here — their platform role (User.role) is unaffected.

export interface BackfillCompany {
  id: string
  companyName: string
  organizationId: string | null
}

export interface BackfillUser {
  id: string
  email: string
  companyId: string
}

export interface BackfillMembership {
  userId: string
  organizationId: string
}

export interface PlannedOrganization {
  companyId: string
  name: string
}

export interface PlannedMembership {
  userId: string
  email: string
  companyId: string
  /** Existing organization id, or null when it is created by this same plan. */
  organizationId: string | null
}

export interface BackfillPlan {
  organizations: PlannedOrganization[]
  memberships: PlannedMembership[]
}

function membershipKey(userId: string, organizationId: string): string {
  return `${userId}\u0000${organizationId}`
}

/**
 * What the backfill would create. Idempotent by construction: companies that
 * already have an organization are not re-created, and a membership is planned
 * only when the (user, company's organization) pair does not exist yet. On a
 * fully backfilled database the plan is empty.
 */
export function planOrganizationBackfill(
  companies: BackfillCompany[],
  users: BackfillUser[],
  memberships: BackfillMembership[]
): BackfillPlan {
  const existing = new Set(memberships.map((m) => membershipKey(m.userId, m.organizationId)))
  const companyById = new Map(companies.map((c) => [c.id, c]))

  const organizations: PlannedOrganization[] = companies
    .filter((c) => c.organizationId === null)
    .map((c) => ({ companyId: c.id, name: c.companyName }))

  const planned: PlannedMembership[] = []
  for (const user of users) {
    const company = companyById.get(user.companyId)
    if (!company) continue // dangling FK cannot happen (users.companyId is a FK); be safe
    if (company.organizationId === null) {
      planned.push({ userId: user.id, email: user.email, companyId: company.id, organizationId: null })
    } else if (!existing.has(membershipKey(user.id, company.organizationId))) {
      planned.push({
        userId: user.id,
        email: user.email,
        companyId: company.id,
        organizationId: company.organizationId,
      })
    }
  }

  return { organizations, memberships: planned }
}

export interface BackfillVerification {
  companiesTotal: number
  companiesWithOrg: number
  companiesWithoutOrg: number
  usersWithCompany: number
  usersWithMatchingMembership: number
  usersMissingMembership: number
  organizations: number
  memberships: number
  /** True when every company has an org and every user has its matching membership. */
  ok: boolean
}

/**
 * Verification counts. A user "has the matching membership" when a membership
 * exists for (user, organization of user's company); a user whose company has no
 * organization counts as missing.
 */
export function verifyOrganizationBackfill(
  companies: BackfillCompany[],
  users: BackfillUser[],
  memberships: BackfillMembership[],
  organizationCount: number
): BackfillVerification {
  const existing = new Set(memberships.map((m) => membershipKey(m.userId, m.organizationId)))
  const orgByCompany = new Map(companies.map((c) => [c.id, c.organizationId]))

  const companiesWithOrg = companies.filter((c) => c.organizationId !== null).length
  const usersWithMatchingMembership = users.filter((u) => {
    const orgId = orgByCompany.get(u.companyId)
    return orgId != null && existing.has(membershipKey(u.id, orgId))
  }).length

  const companiesWithoutOrg = companies.length - companiesWithOrg
  const usersMissingMembership = users.length - usersWithMatchingMembership

  return {
    companiesTotal: companies.length,
    companiesWithOrg,
    companiesWithoutOrg,
    usersWithCompany: users.length,
    usersWithMatchingMembership,
    usersMissingMembership,
    organizations: organizationCount,
    memberships: memberships.length,
    ok: companiesWithoutOrg === 0 && usersMissingMembership === 0,
  }
}

/** Verification as it would look after applying `plan` to the given state. */
export function projectVerification(
  companies: BackfillCompany[],
  users: BackfillUser[],
  memberships: BackfillMembership[],
  organizationCount: number,
  plan: BackfillPlan
): BackfillVerification {
  // Give each to-be-created org a placeholder id so the same verifier applies.
  const placeholder = (companyId: string): string => `planned:${companyId}`
  const projectedCompanies = companies.map((c) =>
    c.organizationId === null ? { ...c, organizationId: placeholder(c.id) } : c
  )
  const projectedMemberships = [
    ...memberships,
    ...plan.memberships.map((m) => ({
      userId: m.userId,
      organizationId: m.organizationId ?? placeholder(m.companyId),
    })),
  ]
  return verifyOrganizationBackfill(
    projectedCompanies,
    users,
    projectedMemberships,
    organizationCount + plan.organizations.length
  )
}
