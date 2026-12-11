import 'dotenv/config'
import type { Prisma } from '@prisma/client'
import { prisma } from '../db/prisma'
import { runUnscoped } from '../db/unscoped'
import { readStoredConditions } from '../tender-conditions/view'
import { requirementHandling } from '../tender-conditions/requirements'
import { baseKey, isAutoCheck, planRemap, restoreMapping } from '../tender-conditions/remap'

/**
 * Re-attach the requirement marks a regeneration left in "Ya no figuran en el
 * pliego actual" to the call's CURRENT requirements (same base key, or a
 * retired title similar ≥ 0.8 to a current one). Every company that follows
 * the call; automatic coverage rows are left alone; a mark is never deleted
 * nor overwritten (a target already marked keeps its row, and the orphan
 * stays). Dry-run by default.
 *
 * Usage: npm run conditions:restore-checks -- 1390749            (dry-run)
 *        APPLY=1 npm run conditions:restore-checks -- 1390749
 */
async function main(): Promise<void> {
  const tenderId = process.argv[2]?.trim()
  if (!tenderId) throw new Error('Falta el id del llamado: npm run conditions:restore-checks -- <tenderId>')
  const apply = process.env.APPLY === '1'

  await runUnscoped("restore every company's requirement marks of one call", async () => {
    const row = await prisma.tenderConditions.findUnique({ where: { globalTenderId: tenderId } })
    const current = readStoredConditions(row?.data)
    if (!row || !current) throw new Error(`${tenderId}: sin condiciones guardadas`)
    if (current.requirementsMissing || current.requirements.length === 0) {
      throw new Error(`${tenderId}: la versión actual no tiene requisitos — regenerá antes de restaurar`)
    }
    const handling = new Map(current.requirements.map((r) => [r.key, requirementHandling(r)]))
    const opportunities = await prisma.opportunity.findMany({
      where: { OR: [{ externalId: tenderId }, { opportunityId: tenderId }, { opportunityId: `arce|${tenderId}` }] },
      select: { id: true },
    })
    const rows = await prisma.requirementCheck.findMany({
      where: { opportunityId: { in: opportunities.map((o) => o.id) } },
      select: { id: true, opportunityId: true, requirementKey: true, status: true, note: true },
    })
    const orphans = rows.filter((r) => !handling.has(r.requirementKey) && !isAutoCheck(r, null))
    const retired = current.retiredRequirements ?? []
    const mapping = restoreMapping(
      orphans.map((r) => r.requirementKey),
      retired,
      current.requirements
    )
    const plan = planRemap(rows, mapping)
    const title = new Map(current.requirements.map((r) => [r.key, r.title]))
    const retiredTitle = new Map(retired.map((r) => [r.key, r.title]))
    console.log(
      `[CRIBAL][CONDICIONES] ${tenderId}: ${opportunities.length} oportunidad(es), ${rows.length} marca(s), ${orphans.length} en "Ya no figuran"; ${plan.length} se re-enganchan${apply ? '' : ' (dry-run)'}`
    )
    const byId = new Map(rows.map((r) => [r.id, r]))
    for (const p of plan) {
      const r = byId.get(p.id)
      if (!r) continue
      const from = retiredTitle.get(r.requirementKey) ?? retiredTitle.get(baseKey(r.requirementKey)) ?? r.requirementKey
      console.log(`  ${r.opportunityId}: «${from}» → «${title.get(p.key) ?? p.key}» (${r.status}${r.note ? `, nota: ${r.note}` : ''})`)
    }
    const left = orphans.filter((o) => !plan.some((p) => p.id === o.id))
    for (const o of left) console.log(`  ${o.opportunityId}: sigue en "Ya no figuran": ${retiredTitle.get(o.requirementKey) ?? o.requirementKey}`)
    if (!apply || plan.length === 0) return

    const restored = new Set(plan.map((p) => byId.get(p.id)?.requirementKey))
    await prisma.$transaction(async (tx) => {
      for (const p of plan) await tx.requirementCheck.update({ where: { id: p.id }, data: { requirementKey: `~remap~${p.id}` } })
      for (const p of plan) await tx.requirementCheck.update({ where: { id: p.id }, data: { requirementKey: p.key } })
      // Keep the retired list for the marks that are still orphans only.
      const stillRetired = retired.filter((r) => !restored.has(r.key) || left.some((o) => baseKey(o.requirementKey) === r.key))
      await tx.tenderConditions.update({
        where: { globalTenderId: tenderId },
        data: { data: { ...current, retiredRequirements: stillRetired } as unknown as Prisma.InputJsonValue },
      })
    })
    console.log(`[CRIBAL][CONDICIONES] ${tenderId}: ${plan.length} marca(s) restaurada(s)`)
  })
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
