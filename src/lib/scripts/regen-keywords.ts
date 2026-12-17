import 'dotenv/config'
import { prisma } from '../db/prisma'
import { runUnscoped } from '../db/unscoped'
import { proposeKeywords, REGEN_MODEL } from '../keywords/regen'
import { applyKeywordSuggestions, suggestKeywordChanges } from '../keywords/pliego-vocabulary'

/**
 * CRIBA2 Part 5 / CRIBA2.1 Part 3: suggest keywords (and exclusions) in pliego
 * vocabulary from each company's description. Dry-run by default: prints the
 * suggestions — keywords to add, current one-word ambiguous keywords to
 * replace, exclusions to add — and writes nothing. A keyword the company has
 * is never dropped unless it is ambiguous. With --apply, accepts every
 * suggestion and saves relevantKeywords and excludedKeywords — ADMIN ONLY:
 * users review and accept suggestions themselves in Mi empresa → Perfil de
 * búsqueda ("Sugerir palabras clave", CRIBA2.1 Part 4).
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
  if (apply) {
    console.warn(
      '[REGEN-KEYWORDS] ⚠ --apply es solo para admin: acepta TODAS las sugerencias sin que el usuario las revise. ' +
        'Lo normal es que cada empresa las revise en Mi empresa → Perfil de búsqueda → «Sugerir palabras clave».'
    )
  }
  console.log(`[REGEN-KEYWORDS] ${companies.length} empresa(s) — modelo ${REGEN_MODEL} — ${apply ? 'APLICANDO' : 'dry-run (no se guarda nada; --apply para guardar)'}`)
  let totalCost = 0
  for (const company of companies) {
    console.log(`\n=== ${company.companyName} (${company.id})`)
    try {
      const proposal = await proposeKeywords(company)
      totalCost += proposal.costUsd
      const current = { keywords: company.relevantKeywords, exclusions: company.excludedKeywords }
      const suggestions = suggestKeywordChanges(current, proposal)
      const removeLines = suggestions.remove.map((r) => (r.replacement ? `${r.term} → ${r.replacement}` : `${r.term} (ambigua, sin reemplazo)`))
      console.log(`Keywords: ${company.relevantKeywords.length} actuales, ${proposal.keywords.length} propuestas`)
      console.log(list('+ sugeridas para agregar', suggestions.add))
      console.log(list('- sugeridas para quitar (ambiguas)', removeLines))
      console.log(`Exclusiones: ${company.excludedKeywords.length} actuales`)
      console.log(list('+ sugeridas para agregar', suggestions.addExclusions))
      if (apply) {
        const next = applyKeywordSuggestions(current, {
          add: suggestions.add,
          remove: suggestions.remove.map((r) => r.term),
          addExclusions: suggestions.addExclusions,
        })
        await prisma.companyConfig.update({
          where: { id: company.id },
          data: { relevantKeywords: next.keywords, excludedKeywords: next.exclusions },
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
