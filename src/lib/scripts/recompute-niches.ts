import 'dotenv/config'
import { prisma } from '../db/prisma'
import { recomputeNiches } from '../pipeline/niches'
import { triageConfig } from '../pipeline/triage'
import {
  assessNicheRelevance,
  DEMOTED_FIT_REASON_PREFIX,
  demotedFitReason,
  estimateNicheRelevanceUsd,
  isDemotedFitReason,
  nicheGateScope,
  nicheRelevanceConfig,
  parseDemotedFitReason,
  planNicheGate,
  verdictLabel,
  type FailureForRelevance,
  type GateFailure,
  type NichePlanEntry,
  type NicheRelevanceVerdict,
} from '../niches/relevance'

/**
 * Re-evaluate every company's niches (CRIBA2.4 / 2.5) and recompute them.
 *
 *   npm run recompute:niches             → dry run: lists, per company, every
 *                                          judged failure and what would change
 *   npm run recompute:niches -- --apply  → applies it, then rebuilds the niches
 *
 * Judged: the NUCLEO / ADYACENTE failures and the ones an earlier version of
 * this gate took out (fitReason "Fuera de rubro (…"), so a change of criterion
 * can bring niches back. Never judged: the failures of niches the user is
 * exploring, discarded or archived by hand (lib/niches/relevance.ts,
 * nicheGateScope). The gate is the company's exclusions, then the cheap model:
 * direct-bid question for "Tu especialidad", adjacency for "Cercano", both
 * (especialidad first) for a failure taken out under CRIBA2.4, whose level was
 * not kept.
 *
 * --apply: failures out of the line become FUERA (fitReason keeps the previous
 * one); NUEVO niches left with none are ARCHIVADO, never deleted. Failures that
 * pass again get back their level and previous fitReason; a niche the gate had
 * archived that gets failures back is NUEVO again. The dry run calls the model
 * too (that is how it knows); it writes nothing.
 */
const APPLY = process.argv.includes('--apply')

function printEntries(title: string, entries: NichePlanEntry[]): void {
  if (entries.length === 0) return
  console.log(`  ${title} (${entries.length}):`)
  for (const { niche, reasons, total } of entries) {
    console.log(`    - ${niche.label} [${niche.status}] — ${reasons.length}/${total} fallo(s)`)
  }
}

/** Every judged failure: whether it was out by this gate, how it was judged, score and reason. */
function printVerdicts(
  failures: { id: string; title: string; objectDescription: string | null; description: string | null; demoted: boolean }[],
  verdicts: ReadonlyMap<string, NicheRelevanceVerdict>
): void {
  if (failures.length === 0) return
  console.log('  Fallos evaluados:')
  for (const f of failures) {
    const v = verdicts.get(f.id)
    if (!v) continue
    const text = (f.objectDescription || f.description || f.title).replace(/\s+/g, ' ').slice(0, 80)
    const outcome = !v.decided ? 'igual' : f.demoted ? (v.relevant ? 'vuelve' : 'sigue afuera') : v.relevant ? 'queda' : 'sale'
    console.log(`    ${outcome}${f.demoted ? ' (estaba fuera de rubro)' : ''} · ${verdictLabel(v)} · ${text}`)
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
    // Active failures, the ones this gate took out, and any other linked to a niche
    // (they tell a niche archived by hand from one the gate archived).
    const rows = await prisma.failedTender.findMany({
      where: {
        companyId: company.id,
        OR: [
          { nicheCategory: { not: 'FUERA' } },
          { fitReason: { startsWith: DEMOTED_FIT_REASON_PREFIX } },
          { nicheId: { not: null } },
        ],
      },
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
    const niches = await prisma.niche.findMany({ where: { companyId: company.id }, select: { id: true, label: true, status: true } })

    const gateFailures: GateFailure[] = rows.map((r) => ({
      id: r.id,
      nicheId: r.nicheId,
      state: r.nicheCategory !== 'FUERA' ? 'active' : isDemotedFitReason(r.fitReason) ? 'demoted' : 'other',
    }))
    const scope = nicheGateScope(niches, gateFailures)
    const toJudge = rows
      .filter((r) => scope.evaluateIds.has(r.id))
      .map((r) => {
        const demoted = r.nicheCategory === 'FUERA'
        const parsed = demoted && r.fitReason ? parseDemotedFitReason(r.fitReason) : null
        const category: FailureForRelevance['category'] = parsed ? parsed.category : r.nicheCategory === 'NUCLEO' ? 'NUCLEO' : 'ADYACENTE'
        return { ...r, category, demoted, previous: parsed?.previous ?? null }
      })

    const estimate = estimateNicheRelevanceUsd(company, toJudge, config.model)
    const outcome = await assessNicheRelevance(company, toJudge, config)
    totalUsd += outcome.costUsd
    const plan = planNicheGate(niches, gateFailures, scope, outcome.verdicts)
    const demotedBefore = toJudge.filter((f) => f.demoted).length

    console.log(
      `\n[CRIBAL][NICHOS] ${company.companyName}: ${toJudge.length} fallo(s) evaluados (${demotedBefore} estaban fuera de rubro), ${plan.demote.length} salen, ${plan.restore.length} vuelven, ${plan.archive.length} nicho(s) a archivar, ${plan.reopen.length} a reabrir · costo ${outcome.costUsd.toFixed(4)} USD (estimado ${estimate.toFixed(4)})${outcome.failedBatches > 0 ? ` · ${outcome.failedBatches} tanda(s) fallidas: esos fallos quedan como están` : ''}`
    )
    printVerdicts(toJudge, outcome.verdicts)
    printEntries('Se archivarían', plan.archive)
    printEntries('Pierden fallos, el nicho queda', plan.trimmed)
    printEntries('Se recuperarían (vuelven a NUEVO)', plan.reopen)
    if (scope.untouched.length > 0) {
      console.log(`  No se tocan (${scope.untouched.length}):`)
      for (const { niche, reason } of scope.untouched) console.log(`    - ${niche.label} [${niche.status}] — ${reason}`)
    }

    if (!APPLY) continue
    const byId = new Map(toJudge.map((f) => [f.id, f]))
    await prisma.$transaction(async (tx) => {
      for (const { failureId, verdict } of plan.demote) {
        await tx.failedTender.update({
          where: { id: failureId },
          data: { nicheCategory: 'FUERA', missingCapability: null, fitReason: demotedFitReason(verdict, byId.get(failureId)?.fitReason ?? null) },
        })
      }
      for (const { failureId, category } of plan.restore) {
        await tx.failedTender.update({
          where: { id: failureId },
          data: { nicheCategory: category, fitReason: byId.get(failureId)?.previous ?? null },
        })
      }
      await tx.niche.updateMany({ where: { companyId: company.id, id: { in: plan.archive.map((e) => e.niche.id) } }, data: { status: 'ARCHIVADO' } })
      await tx.niche.updateMany({ where: { companyId: company.id, id: { in: plan.reopen.map((e) => e.niche.id) } }, data: { status: 'NUEVO' } })
    })
    const count = await recomputeNiches(company.id)
    // A recovered failure that had been unlinked may be relinked to a niche the
    // gate archived (same organismo + article code): that niche reopens too.
    if (scope.gateArchivedIds.size > 0) {
      await prisma.niche.updateMany({
        where: {
          companyId: company.id,
          id: { in: [...scope.gateArchivedIds] },
          status: 'ARCHIVADO',
          failures: { some: { nicheCategory: { not: 'FUERA' } } },
        },
        data: { status: 'NUEVO' },
      })
    }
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
