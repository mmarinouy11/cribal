import 'dotenv/config'
import { prisma } from '../db/prisma'
import { recomputeNiches } from '../pipeline/niches'
import { triageConfig } from '../pipeline/triage'
import {
  assessNicheRelevance,
  demotedFitReason,
  estimateNicheRelevanceUsd,
  nicheRelevanceConfig,
  planNicheArchival,
  verdictLabel,
  type NichePlanEntry,
  type NicheRelevanceVerdict,
} from '../niches/relevance'

/**
 * Re-evaluate every company's niches (CRIBA2.4) and recompute them.
 *
 *   npm run recompute:niches             → dry run: lists, per company, which
 *                                          niches it would archive and why
 *   npm run recompute:niches -- --apply  → applies: the failures out of the
 *                                          company's line become FUERA, niches
 *                                          left with none are ARCHIVADO (never
 *                                          deleted), then the niches are rebuilt
 *
 * Every non-FUERA failed tender goes through the relevance gate
 * (lib/niches/relevance.ts: the company's exclusions, then the cheap model:
 * direct-bid question for "Tu especialidad", adjacency for "Cercano"). The
 * dry run calls the triage model too (that is how it knows); it writes nothing.
 */
const APPLY = process.argv.includes('--apply')

function printEntries(title: string, entries: NichePlanEntry[]): void {
  if (entries.length === 0) return
  console.log(`  ${title} (${entries.length}):`)
  for (const { niche, reasons } of entries) {
    console.log(`    - ${niche.label} [${niche.status}] — ${reasons.length}/${niche.failureIds.length} fallo(s) fuera de rubro`)
  }
}

/** Every judged failure: how it was judged (especialidad / cercano), score and reason. */
function printVerdicts(
  failures: { id: string; title: string; objectDescription: string | null; description: string | null }[],
  verdicts: ReadonlyMap<string, NicheRelevanceVerdict>
): void {
  if (failures.length === 0) return
  console.log('  Fallos evaluados:')
  for (const f of failures) {
    const v = verdicts.get(f.id)
    if (!v) continue
    const text = (f.objectDescription || f.description || f.title).replace(/\s+/g, ' ').slice(0, 80)
    console.log(`    ${v.relevant ? 'queda' : 'sale '} · ${verdictLabel(v)} · ${text}`)
  }
}

async function main(): Promise<void> {
  const config = nicheRelevanceConfig(triageConfig())
  const companies = await prisma.companyConfig.findMany({
    select: { id: true, companyName: true, description: true, capabilities: true, relevantKeywords: true, excludedKeywords: true },
  })
  console.log(
    `[CRIBAL][NICHOS] ${APPLY ? 'APLICANDO' : 'MODO PRUEBA (sin cambios; usá -- --apply para aplicar)'} — ${companies.length} empresa(s), modelo=${config.model} puntaje_min=${config.minScore}`
  )

  let totalUsd = 0
  for (const company of companies) {
    const rows = await prisma.failedTender.findMany({
      where: { companyId: company.id, nicheCategory: { not: 'FUERA' } },
      select: {
        id: true,
        nicheCategory: true,
        title: true,
        description: true,
        objectDescription: true,
        organismo: true,
        tenderItems: true,
        fitReason: true,
        nicheId: true,
      },
    })
    const failures = rows.map((r) => ({ ...r, category: r.nicheCategory === 'NUCLEO' ? ('NUCLEO' as const) : ('ADYACENTE' as const) }))
    const niches = await prisma.niche.findMany({
      where: { companyId: company.id },
      select: { id: true, label: true, status: true },
    })
    const estimate = estimateNicheRelevanceUsd(company, failures, config.model)
    const outcome = await assessNicheRelevance(company, failures, config)
    totalUsd += outcome.costUsd

    const failureIdsByNiche = new Map<string, string[]>()
    for (const f of failures) {
      if (!f.nicheId) continue
      failureIdsByNiche.set(f.nicheId, [...(failureIdsByNiche.get(f.nicheId) ?? []), f.id])
    }
    const plan = planNicheArchival(
      niches.map((n) => ({ ...n, failureIds: failureIdsByNiche.get(n.id) ?? [] })).filter((n) => n.failureIds.length > 0),
      outcome.verdicts
    )
    // Failures out of the line that are in no niche yet: demoted too.
    const inPlan = new Set(plan.demotedFailureIds)
    const exploringIds = new Set(plan.exploring.flatMap((e) => e.niche.failureIds))
    const loose = failures.filter((f) => !f.nicheId && outcome.verdicts.get(f.id)?.relevant === false && !inPlan.has(f.id) && !exploringIds.has(f.id))
    const demotedIds = [...plan.demotedFailureIds, ...loose.map((f) => f.id)]

    console.log(
      `\n[CRIBAL][NICHOS] ${company.companyName}: ${failures.length} fallo(s) evaluados, ${demotedIds.length} fuera de rubro, ${plan.archive.length} nicho(s) a archivar · costo ${outcome.costUsd.toFixed(4)} USD (estimado ${estimate.toFixed(4)})${outcome.failedBatches > 0 ? ` · ${outcome.failedBatches} tanda(s) fallidas: esos fallos se mantienen` : ''}`
    )
    printVerdicts(failures, outcome.verdicts)
    printEntries('Se archivarían', plan.archive)
    printEntries('Pierden fallos, el nicho queda', plan.trimmed)
    printEntries('No se tocan (los estás explorando)', plan.exploring)

    if (!APPLY) continue
    const byId = new Map(failures.map((f) => [f.id, f]))
    await prisma.$transaction(async (tx) => {
      for (const id of demotedIds) {
        const verdict = outcome.verdicts.get(id)
        if (!verdict) continue
        await tx.failedTender.update({
          where: { id },
          data: { nicheCategory: 'FUERA', missingCapability: null, fitReason: demotedFitReason(verdict, byId.get(id)?.fitReason ?? null) },
        })
      }
      await tx.niche.updateMany({ where: { companyId: company.id, id: { in: plan.archive.map((e) => e.niche.id) } }, data: { status: 'ARCHIVADO' } })
    })
    const count = await recomputeNiches(company.id)
    console.log(`[CRIBAL][NICHOS] ${company.companyName}: aplicado, ${count} nicho(s) activos recomputados`)
  }

  console.log(`\n[CRIBAL][NICHOS] ${APPLY ? 'Recompute aplicado' : 'Modo prueba terminado'} — costo total ${totalUsd.toFixed(4)} USD`)
}

main()
  .catch((error) => {
    console.error('[CRIBAL][NICHOS] Recompute falló:', error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
