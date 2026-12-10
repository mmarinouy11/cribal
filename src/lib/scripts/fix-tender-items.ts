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
 * Backfill for MKT1: re-parse the tender items (with characteristics — linked
 * through each item's "Características del Ítem" modal — and item currency).
 *
 * Which tenders (env):
 *  - ONLY_OPEN=1 (default): tenders of OPEN opportunities; ONLY_OPEN=0: of
 *    every pipeline opportunity;
 *  - ALL=1: also global_tenders rows without such opportunities whose items
 *    have no characteristics (old shape or empty);
 *  - LIMIT=N: at most N tenders (default 50).
 * Source: the detail HTML cached in global_tenders first (when it parses
 * cleanly and yields characteristics), else the ARCE call view
 * (/mostrar-llamado/1), at least 1 s between ARCE fetches.
 *
 * Prints, per tender, the source, items and ítems_con_características. Dry-run
 * by default; APPLY=1 writes global_tenders and every opportunity of that
 * tender (any company).
 *
 * Usage: npm run fix:tender-items                    (dry-run, 50 open tenders)
 *        APPLY=1 LIMIT=200 npm run fix:tender-items  (apply)
 */

const PACE_MS = 1000
const DEFAULT_LIMIT = 50

function itemsOf(value: Prisma.JsonValue | null): TenderItem[] {
  return Array.isArray(value) ? (value as unknown as TenderItem[]) : []
}

function withCharacteristics(items: TenderItem[]): number {
  return items.filter((i) => Object.keys(i.characteristics ?? {}).length > 0).length
}

/** Items parsed from a page look right: no "Ítem Nº" left in names, no name word used as unit. */
function looksSane(items: TenderItem[]): boolean {
  return (
    items.length > 0 &&
    items.every(
      (i) => !/^[íi]tem\s*n/i.test(i.name) && !(i.unit && i.name.toUpperCase().split(/\s+/).includes(i.unit.toUpperCase()))
    )
  )
}

async function main(): Promise<void> {
  const apply = process.env.APPLY === '1'
  const onlyOpen = process.env.ONLY_OPEN !== '0'
  const includeGlobals = process.env.ALL === '1'
  const limit = Number(process.env.LIMIT) > 0 ? Number(process.env.LIMIT) : DEFAULT_LIMIT
  const now = new Date()

  // Opportunities of every company (maintenance scan).
  const opportunities = await runUnscoped('fix:tender-items maintenance scan', () =>
    prisma.opportunity.findMany({
      where: { ...(onlyOpen ? activeOpportunityWhere(now) : {}), source: { not: 'onboarding' } },
      select: { id: true, opportunityId: true, externalId: true, tenderItems: true },
    })
  )
  const oppsByTender = new Map<string, typeof opportunities>()
  for (const opp of opportunities) {
    const id = arceTenderId(opp)
    oppsByTender.set(id, [...(oppsByTender.get(id) ?? []), opp])
  }

  // Shared rows without characteristics (only with ALL=1).
  const globals = includeGlobals
    ? await prisma.globalTender.findMany({
        where: { tenderItems: { not: Prisma.AnyNull } },
        select: { tenderId: true, tenderItems: true },
      })
    : []
  const bareGlobals = globals
    .filter((g) => !oppsByTender.has(g.tenderId) && withCharacteristics(itemsOf(g.tenderItems)) === 0)
    .map((g) => g.tenderId)

  const candidates = [...oppsByTender.keys(), ...bareGlobals]
  const tenderIds = candidates.slice(0, limit)
  console.log(
    `[CRIBAL][FIX] ${opportunities.length} oportunidad(es) ${onlyOpen ? 'abiertas' : 'del pipeline'}${includeGlobals ? `, ${bareGlobals.length} fila(s) de global_tenders sin características` : ''} → ${candidates.length} llamado(s); se revisan ${tenderIds.length} (LIMIT=${limit})${apply ? '' : ' (dry-run)'}`
  )

  const stats = { fromCache: 0, fromCallView: 0, failed: 0, noItems: 0, changed: 0, opportunitiesUpdated: 0, globalsUpdated: 0, tendersWithCharacteristics: 0, itemsWithCharacteristics: 0 }
  let fetched = 0

  for (const tenderId of tenderIds) {
    // 1. Cached detail HTML, when it parses cleanly and carries characteristics.
    const cached = await prisma.globalTender.findUnique({ where: { tenderId }, select: { detailHtml: true } })
    const cachedItems = cached?.detailHtml ? parseTenderDetail(cached.detailHtml).items : []
    let items: TenderItem[] = []
    let source = ''
    if (looksSane(cachedItems) && withCharacteristics(cachedItems) > 0) {
      items = cachedItems
      source = 'caché'
      stats.fromCache++
    } else {
      // 2. The call view, paced.
      if (fetched > 0) await delay(PACE_MS)
      fetched++
      try {
        items = (await fetchCallViewDetail(tenderId)).tenderItems
        source = 'vista del llamado'
        stats.fromCallView++
      } catch {
        if (looksSane(cachedItems)) {
          items = cachedItems
          source = 'caché (ARCE no respondió)'
          stats.fromCache++
        } else {
          stats.failed++
          console.log(`  ${tenderId}: sin respuesta de ARCE y sin HTML en caché utilizable — se omite`)
          continue
        }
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
    if (chars > 0) stats.tendersWithCharacteristics++
    const renamed = before.filter((b, k) => items[k] && b.name !== items[k].name).length
    console.log(
      `  ${tenderId}: ${items.length} ítem(s) · ítems_con_características=${chars} · con moneda=${items.filter((x) => x.currency).length}${renamed ? ` · ${renamed} nombre(s) corregidos` : ''} · ${opps.length} oportunidad(es) · ${source}${changed ? '' : ' · sin cambios'}`
    )
    if (!changed) continue
    stats.changed++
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
    `[CRIBAL][FIX] caché=${stats.fromCache} vista del llamado=${stats.fromCallView} fallidos=${stats.failed} sin_ítems=${stats.noItems} con_cambios=${stats.changed} llamados_con_características=${stats.tendersWithCharacteristics} ítems_con_características=${stats.itemsWithCharacteristics}`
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
