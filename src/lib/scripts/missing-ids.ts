import 'dotenv/config'
import { prisma } from '../db/prisma'
import { fiscalIdsProblems } from '../rut-uy'

/**
 * PERFIL2: list companies whose RUT or razón social is missing or invalid.
 * Read-only. Without both, the award follow-up cannot tell when the company
 * offered nor bring its results automatically.
 */
async function main(): Promise<void> {
  const companies = await prisma.companyConfig.findMany({
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      companyName: true,
      isActive: true,
      profile: { select: { legalName: true, rut: true } },
    },
  })

  const flagged = companies
    .map((company) => ({
      company,
      problems: fiscalIdsProblems(company.profile?.legalName ?? null, company.profile?.rut ?? null),
    }))
    .filter((row) => row.problems.length > 0)

  if (flagged.length === 0) {
    console.log(`[CRIBAL][IDS] Las ${companies.length} empresa(s) tienen RUT y razón social válidos.`)
    return
  }

  console.log(`[CRIBAL][IDS] ${flagged.length} de ${companies.length} empresa(s) con datos fiscales faltantes o inválidos:`)
  for (const { company, problems } of flagged) {
    const detail = problems
      .map((p) => (p.detail ? `${p.problem} (${p.detail})` : p.problem))
      .join('; ')
    const rut = company.profile?.rut ? ` rut="${company.profile.rut}"` : ''
    const name = company.profile?.legalName ? ` razón social="${company.profile.legalName}"` : ''
    console.log(`  ${company.id}  "${company.companyName}"${company.isActive ? '' : ' [inactiva]'}`)
    console.log(`      ${detail}${rut}${name}`)
  }
}

main()
  .catch((error) => {
    console.error('[CRIBAL][IDS] Error:', error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
