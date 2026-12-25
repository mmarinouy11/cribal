import 'dotenv/config'
import type { Prisma } from '@prisma/client'
import { prisma } from '../db/prisma'
import { runUnscoped } from '../db/unscoped'
import { delay } from '../scraper/fetch-arce'
import { fetchCallViewWithRetry } from '../pipeline/global-ingestion'
import { arceTenderId } from '../opportunities/closing-evidence'
import { planMissingItems } from '../opportunities/missing-items'

/**
 * MKT3c: give their items to opportunities that have none although ARCE
 * publishes them (closed calls added by hand before MKT3c: the enrichment of
 * a resolved call skipped the items). Reads each tender's call view
 * (/mostrar-llamado/1), paced, and writes the items to global_tenders and to
 * every opportunity of that tender still without them (any company, any
 * state). A tender whose call view has no items is left as is.
 *
 *   npm run opportunities:backfill-items               dry run: tenders, items found, opportunities
 *   npm run opportunities:backfill-items -- --apply    write them
 *   LIMIT=N (default 100 tenders)
 */
const APPLY = process.argv.includes('--apply')
const LIMIT = Number(process.env.LIMIT) > 0 ? Number(process.env.LIMIT) : 100
const PACE_MS = 1000

async function main(): Promise<void> {
  const opportunities = await runUnscoped('opportunities:backfill-items maintenance scan', () =>
    prisma.opportunity.findMany({
      select: { id: true, companyId: true, externalId: true, opportunityId: true, tenderItems: true },
      orderBy: { createdAt: 'desc' },
    })
  )
  const rows = opportunities.map((o) => ({
    id: o.id,
    companyId: o.companyId,
    tenderId: arceTenderId(o),
    tenderItems: o.tenderItems,
  }))
  const shared = await prisma.globalTender.findMany({
    where: { tenderId: { in: [...new Set(rows.map((r) => r.tenderId))] } },
    select: { tenderId: true, tenderItems: true },
  })
  const sharedItems = new Map<string, Prisma.JsonValue | null>(shared.map((g) => [g.tenderId, g.tenderItems]))
  const plan = planMissingItems(rows, sharedItems, LIMIT)

  console.log(`${APPLY ? 'APLICANDO' : 'DRY RUN'} — ${plan.size} llamado(s) con oportunidades sin ítems`)
  let found = 0
  let updated = 0
  for (const [tenderId, targets] of plan) {
    await delay(PACE_MS)
    let detail: Awaited<ReturnType<typeof fetchCallViewWithRetry>>
    try {
      detail = await fetchCallViewWithRetry(tenderId)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.log(`  ${tenderId}: ARCE no respondió (${message}); se omite`)
      continue
    }
    const count = detail.tenderItems.length
    if (count === 0) {
      console.log(`  ${tenderId}: ARCE no publica ítems; se omite`)
      continue
    }
    found++
    const items = detail.tenderItems as unknown as Prisma.InputJsonValue
    console.log(`  ${tenderId}: ${count} ítem(s) → ${targets.length} oportunidad(es)`)
    if (!APPLY) continue
    await prisma.globalTender.upsert({
      where: { tenderId },
      create: {
        tenderId,
        tenderItems: items,
        articleCodes: detail.articleCodes,
        objectDescription: detail.objectDescription,
        detailFetchedAt: new Date(),
      },
      update: { tenderItems: items, articleCodes: detail.articleCodes, detailFetchedAt: new Date() },
    })
    for (const target of targets) {
      await prisma.opportunity.update({
        where: { id: target.id, companyId: target.companyId },
        data: { tenderItems: items },
      })
      updated++
    }
  }
  console.log(
    APPLY
      ? `Listo: ${found} llamado(s) con ítems, ${updated} oportunidad(es) actualizadas.`
      : `${found} llamado(s) con ítems en ARCE. Corré con -- --apply para guardarlos.`
  )
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
