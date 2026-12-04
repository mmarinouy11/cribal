import 'dotenv/config'
import { prisma } from '../db/prisma'
import { runUnscoped } from '../db/unscoped'
import { auditTenantRows, type AuditedRow } from '../orgs/tenant-fk-audit'

/**
 * READ-ONLY orphan check before the FK migration for MarketAnalysis, Proposal,
 * PliegoChat and ProposalChat. For each table it reports rows whose companyId
 * has no CompanyConfig, and rows whose companyId differs from their
 * opportunity's companyId, with counts and up to 5 sample ids. Writes nothing
 * and always exits 0.
 *
 *   npm run audit:tenant-fks
 */

const TAG = '[CRIBAL][AUDIT-FK]'
const SAMPLE = 5

const select = { id: true, companyId: true, opportunity: { select: { companyId: true } } } as const

type Loaded = { id: string; companyId: string; opportunity: { companyId: string } }

function toAudited(rows: Loaded[]): AuditedRow[] {
  return rows.map((r) => ({ id: r.id, companyId: r.companyId, opportunityCompanyId: r.opportunity.companyId }))
}

async function main(): Promise<void> {
  const companyIds = new Set(
    (await prisma.companyConfig.findMany({ select: { id: true } })).map((c) => c.id)
  )

  const tables: [string, () => Promise<Loaded[]>][] = [
    ['market_analyses', () => prisma.marketAnalysis.findMany({ select })],
    ['proposals', () => prisma.proposal.findMany({ select })],
    ['pliego_chats', () => prisma.pliegoChat.findMany({ select })],
    ['proposal_chats', () => prisma.proposalChat.findMany({ select })],
  ]

  let problems = 0
  console.log(`${TAG} empresas=${companyIds.size} (solo lectura)`)
  for (const [table, load] of tables) {
    const audit = auditTenantRows(toAudited(await load()), companyIds)
    problems += audit.orphanCompanyIds.length + audit.mismatchedIds.length
    console.log(
      `${TAG} ${table.padEnd(16)} filas=${audit.total} companyId_sin_empresa=${audit.orphanCompanyIds.length} companyId_distinto_de_oportunidad=${audit.mismatchedIds.length}`
    )
    if (audit.orphanCompanyIds.length > 0) {
      console.log(`    ej. sin empresa: ${audit.orphanCompanyIds.slice(0, SAMPLE).join(', ')}`)
    }
    if (audit.mismatchedIds.length > 0) {
      console.log(`    ej. distinto de la oportunidad: ${audit.mismatchedIds.slice(0, SAMPLE).join(', ')}`)
    }
  }
  console.log(
    problems === 0
      ? `${TAG} OK — 0 huérfanos: se pueden agregar las foreign keys.`
      : `${TAG} ATENCIÓN — ${problems} fila(s) a corregir antes de agregar las foreign keys.`
  )
}

runUnscoped('script audit-tenant-fks: read-only check across every company', main)
  .catch((error) => {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`${TAG} No se pudo completar la auditoría: ${message}`)
  })
  .finally(() => {
    process.exitCode = 0
    void prisma.$disconnect()
  })
