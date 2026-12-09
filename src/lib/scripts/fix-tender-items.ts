import 'dotenv/config'
import { Prisma } from '@prisma/client'
import { prisma } from '../db/prisma'
import { runUnscoped } from '../db/unscoped'
import { delay } from '../scraper/fetch-arce'
import { parseTenderDetail, type TenderItem } from '../scraper/arce-parser'
import { fetchCallViewDetail } from '../pipeline/global-ingestion'
import { activeOpportunityWhere } from '../opportunities/active'
import { arceTenderId } from '../opportunities/closing-evidence'

/**
 * Backfill for MKT1: re-parse the tender items (with characteristics and item
 * currency) of OPEN opportunities and of the global_tenders rows still in the
 * old shape.
 *
 * For each tender: the ARCE call view (/mostrar-llamado/1), paced 500 ms; when
 * ARCE does not answer, the detail page HTML cached in global_tenders. Prints
 * counts per source and what changed. Dry-run by default; APPLY=1 writes the
 * items to global_tenders and to every open opportunity of that tender (any
 * company). LIMIT=N caps the number of tenders (default: all).
 *
 * Usage: npm run fix:tender-items          (dry-run)
 *        APPLY=1 npm run fix:tender-items  (apply)
 */

const PACE_MS = 500

function itemsOf(value: Prisma.JsonValue | null): TenderItem[] {
  return Array.isArray(value) ? (value as unknown as TenderItem[]) : []
}

function oldShape(items: TenderItem[]): boolean {
  return items.some((item) => !('characteristics' in item))
}

function withCharacteristics(items: TenderItem[]): number {
  return items.filter((i) => Object.keys(i.characteristics ?? {}).length > 0).length
}

async function main(): Promise<void> {
  const apply = process.env.APPLY === '1'
  const limit = Number(process.env.LIMIT) > 0 ? Number(process.env.LIMIT) : Infinity
  const now = new Date()

  // Open opportunities of every company (maintenance scan).
  const opportunities = await runUnscoped('fix:tender-items maintenance scan', () =>
    prisma.opportunity.findMany({
      where: { ...activeOpportunityWhere(now), source: { not: 'onboarding' } },
      select: { id: true, opportunityId: true, externalId: true, tenderItems: true },
    })
  )
  const oppsByTender = new Map<string, typeof opportunities>()
  for (const opp of opportunities) {
    const id = arceTenderId(opp)
    oppsByTender.set(id, [...(oppsByTender.get(id) ?? []), opp])
  }

  // Shared rows with items in the old shape (no characteristics field).
  const globals = await prisma.globalTender.findMany({
    where: { tenderItems: { not: Prisma.AnyNull } },
    select: { tenderId: true, tenderItems: true },
  })
  const oldGlobals = globals.filter((g) => oldShape(itemsOf(g.tenderItems))).map((g) => g.tenderId)

  const tenderIds = [...new Set([...oppsByTender.keys(), ...oldGlobals])].slice(0, limit)
  console.log(
    `[CRIBAL][FIX] ${opportunities.length} oportunidad(es) abiertas, ${oldGlobals.length} fila(s) de global_tenders con ítems viejos → ${tenderIds.length} llamado(s) a revisar${apply ? '' : ' (dry-run)'}`
  )

  const stats = { fromCallView: 0, fromCache: 0, failed: 0, noItems: 0, changed: 0, opportunitiesUpdated: 0, globalsUpdated: 0, itemsWithCharacteristics: 0 }

  for (const [i, tenderId] of tenderIds.entries()) {
    if (i > 0) await delay(PACE_MS)
    let items: TenderItem[] = []
    let source = 'vista del llamado'
    try {
      items = (await fetchCallViewDetail(tenderId)).tenderItems
      stats.fromCallView++
    } catch {
      const cached = await prisma.globalTender.findUnique({ where: { tenderId }, select: { detailHtml: true } })
      if (cached?.detailHtml) {
        items = parseTenderDetail(cached.detailHtml).items
        source = 'HTML en caché'
        stats.fromCache++
      } else {
        stats.failed++
        console.log(`  ${tenderId}: sin respuesta de ARCE y sin HTML en caché — se omite`)
        continue
      }
    }
    if (items.length === 0) {
      stats.noItems++
      console.log(`  ${tenderId}: sin ítems (${source}) — se omite`)
      continue
    }

    const opps = oppsByTender.get(tenderId) ?? []
    const before = opps[0] ? itemsOf(opps[0].tenderItems) : itemsOf(globals.find((g) => g.tenderId === tenderId)?.tenderItems ?? null)
    const changed = JSON.stringify(before) !== JSON.stringify(items)
    const chars = withCharacteristics(items)
    stats.itemsWithCharacteristics += chars
    if (!changed) continue
    stats.changed++
    const renamed = before.filter((b, k) => items[k] && b.name !== items[k].name).length
    console.log(
      `  ${tenderId}: ${items.length} ítem(s) (${source}), ${chars} con características, ${items.filter((x) => x.currency).length} con moneda${renamed ? `, ${renamed} nombre(s) corregidos` : ''} · ${opps.length} oportunidad(es)`
    )
    if (!apply) continue

    const json = items as unknown as Prisma.InputJsonValue
    const articleCodes = [...new Set(items.map((x) => x.articleCode).filter((c): c is string => Boolean(c)))]
    await prisma.globalTender.upsert({
      where: { tenderId },
      create: { tenderId, tenderItems: json, articleCodes, detailFetchedAt: now },
      update: { tenderItems: json, articleCodes, detailFetchedAt: now },
    })
    stats.globalsUpdated++
    if (opps.length > 0) {
      const result = await runUnscoped('fix:tender-items apply', () =>
        prisma.opportunity.updateMany({ where: { id: { in: opps.map((o) => o.id) } }, data: { tenderItems: json } })
      )
      stats.opportunitiesUpdated += result.count
    }
  }

  console.log(
    `[CRIBAL][FIX] vista del llamado=${stats.fromCallView} caché=${stats.fromCache} fallidos=${stats.failed} sin_ítems=${stats.noItems} con_cambios=${stats.changed} ítems_con_características=${stats.itemsWithCharacteristics}`
  )
  if (apply) {
    console.log(`[CRIBAL][FIX] global_tenders actualizadas=${stats.globalsUpdated} oportunidades actualizadas=${stats.opportunitiesUpdated}`)
  } else if (stats.changed > 0) {
    console.log('[CRIBAL][FIX] Para aplicar: APPLY=1 npm run fix:tender-items')
  }
}

main()
  .catch((error) => {
    console.error('[CRIBAL][FIX] fix:tender-items falló:', error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
