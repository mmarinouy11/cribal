import 'dotenv/config'
import { prisma } from '../db/prisma'
import { runUnscoped } from '../db/unscoped'
import { proposeKeywords, REGEN_MODEL } from '../keywords/regen'
import { termDiff } from '../keywords/pliego-vocabulary'

/**
 * CRIBA2 Part 5: regenerate each company's keywords (and exclusions) in pliego
 * vocabulary from its description. Dry-run by default: prints current vs
 * proposed (kept / added / removed) and writes nothing. With --apply, saves
 * relevantKeywords and excludedKeywords.
 *
 * Usage: npm run companies:regen-keywords -- [--company <id>] [--apply]
 */
function arg(name: string): string | null {
  const i = process.argv.indexOf(name)
  return i >= 0 ? (process.argv[i + 1] ?? null) : null
}

function list(label: string, terms: string[]): string {
  return `  ${label} (${terms.length}): ${terms.join(', ') || '—'}`
}

async function main(): Promise<void> {
  const companyId = arg('--company')
  const apply = process.argv.includes('--apply')
  const companies = await prisma.companyConfig.findMany({
    where: companyId ? { id: companyId } : { isActive: true },
    orderBy: { companyName: 'asc' },
    select: { id: true, companyName: true, description: true, capabilities: true, relevantKeywords: true, excludedKeywords: true },
  })
  if (companies.length === 0) {
    console.log(companyId ? `No existe la empresa ${companyId}` : 'No hay empresas activas')
    return
  }
  console.log(`[REGEN-KEYWORDS] ${companies.length} empresa(s) — modelo ${REGEN_MODEL} — ${apply ? 'APLICANDO' : 'dry-run (no se guarda nada; --apply para guardar)'}`)
  let totalCost = 0
  for (const company of companies) {
    console.log(`\n=== ${company.companyName} (${company.id})`)
    try {
      const proposal = await proposeKeywords(company)
      totalCost += proposal.costUsd
      const kw = termDiff(company.relevantKeywords, proposal.keywords)
      const ex = termDiff(company.excludedKeywords, proposal.exclusions)
      console.log(`Keywords: ${company.relevantKeywords.length} actuales → ${proposal.keywords.length} propuestas`)
      console.log(list('se mantienen', kw.kept))
      console.log(list('+ agregadas', kw.added))
      console.log(list('- quitadas', kw.removed))
      console.log(`Exclusiones: ${company.excludedKeywords.length} actuales → ${proposal.exclusions.length} propuestas`)
      console.log(list('se mantienen', ex.kept))
      console.log(list('+ agregadas', ex.added))
      console.log(list('- quitadas', ex.removed))
      if (apply) {
        await prisma.companyConfig.update({
          where: { id: company.id },
          data: { relevantKeywords: proposal.keywords, excludedKeywords: proposal.exclusions },
        })
        console.log('  ✓ guardado')
      }
    } catch (error) {
      console.error(`  ✗ ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  console.log(`\n[REGEN-KEYWORDS] costo IA: USD ${totalCost.toFixed(4)}`)
}

runUnscoped('script: companies:regen-keywords reads and (with --apply) updates every company', main)
  .catch((error: unknown) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
