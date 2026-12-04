// Whether anyone can see a company's results, so the scheduled pipeline knows
// whether running it is worth the ARCE + AI cost. Pure (no Prisma import).
//
// Before M1 the only access path was User.companyId. With organizations, a
// company may be reachable only through its organization's memberships (e.g. a
// partner's client company) or a per-company VIEWER access, so all three count.

export interface AccessHolderCounts {
  /** Users whose User.companyId is this company (legacy direct link). */
  directUsers: number
  /** Memberships in the company's organization (0 when it has none). */
  orgMemberships: number
  /** CompanyAccess rows (end-client viewers) on this company. */
  companyAccesses: number
}

/** True when at least one person can access the company by any path. */
export function hasAccessHolders(counts: AccessHolderCounts): boolean {
  return counts.directUsers > 0 || counts.orgMemberships > 0 || counts.companyAccesses > 0
}
