// Read-only audit before adding the missing foreign keys on MarketAnalysis,
// Proposal, PliegoChat and ProposalChat (they carry a companyId with no FK).
// Pure so the classification is unit-tested; scripts/audit-tenant-fks.ts loads
// the rows.

export interface AuditedRow {
  id: string
  companyId: string
  /** companyId of the row's opportunity (the opportunity FK always exists). */
  opportunityCompanyId: string
}

export interface TenantFkAudit {
  total: number
  /** companyId points to no CompanyConfig. */
  orphanCompanyIds: string[]
  /** companyId differs from the opportunity's companyId. */
  mismatchedIds: string[]
}

export function auditTenantRows(rows: AuditedRow[], companyIds: ReadonlySet<string>): TenantFkAudit {
  return {
    total: rows.length,
    orphanCompanyIds: rows.filter((r) => !companyIds.has(r.companyId)).map((r) => r.id),
    mismatchedIds: rows.filter((r) => r.companyId !== r.opportunityCompanyId).map((r) => r.id),
  }
}
