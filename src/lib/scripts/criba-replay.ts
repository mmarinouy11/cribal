import 'dotenv/config'
import { prisma } from '../db/prisma'
import { runUnscoped } from '../db/unscoped'
import type { NormalizedTender } from '../pipeline/normalizer'
import { fetchCallViewWithRetry, loadGenericTenderItems, loadTenderMatchData } from '../pipeline/global-ingestion'
import { ENRICH_CONCURRENCY, forEachConcurrent } from '../pipeline/item-enrichment'
import { isGenericText } from '../pipeline/generic-text'
import type { TenderMatchData } from '../pipeline/match-text'
import type { TenderItemsForMatch } from '../pipeline/keywordFilter'
import { estimateTriage, runTriage, triageConfig, triageLine } from '../pipeline/triage'
import { proposeKeywords } from '../keywords/regen'
import { applyKeywordSuggestions, suggestKeywordChanges } from '../keywords/pliego-vocabulary'
import { compareFilters, entryLine, watchLine, type ReplayCompany, type ReplayRow } from '../criba/replay'

/**
 * CRIBA2 Part 6: replay the keyword/exclusion filter over the tenders that
 * passed the date filter in the pipeline runs of the last N days (their
 * raw_publications), old filter vs new (Parts 2+3). Writes NOTHING.
 *
 *   --days 7            window (default 7)
 *   --company <id>      one company (default: every company with runs)
 *   --with-triage       also run the triage (Part 4) on what the new filter rejects:
 *                       prints an estimated cost first, then the real one
 *   --keywords proposed new filter with every keyword/exclusion suggestion accepted
 *                       (CRIBA2.1 Part 3; one model call per company)
 *   --watch 1395077,…   old → new for these tender ids, per company
 *   --fetch-missing-items  read from ARCE the items of the tenders that have none in
 *                       global_tenders (read-only: nothing is stored), to simulate
 *                       the full item coverage of CRIBA2.1 Part 2
 *
 * The new filter reads global_tenders as it is NOW (items may have been
 * fetched after the run). The triage is replayed without the per-run cap.
 *
 * Usage: npm run criba:replay -- [--days 7] [--company <id>] [--with-triage] [--keywords proposed] [--fetch-missing-items] [--watch ids]
 */
function arg(name: string): string | null {
  const i = process.argv.indexOf(name)
  return i >= 0 ? (process.argv[i + 1] ?? null) : null
}

function asTender(value: unknown): NormalizedTender | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Record<string, unknown>
  if (typeof v.tenderId !== 'string' || typeof v.title !== 'string') return null
  return {
    tenderId: v.tenderId,
    opportunityId: typeof v.opportunityId === 'string' ? v.opportunityId : `arce|${v.tenderId}`,
    title: v.title,
    description: typeof v.description === 'string' ? v.description : '',
    url: typeof v.url === 'string' ? v.url : '',
    publicationDate: typeof v.publicationDate === 'string' ? new Date(v.publicationDate) : null,
    organismo: typeof v.organismo === 'string' ? v.organismo : '',
    tenderType: typeof v.tenderType === 'string' ? v.tenderType : '',
    source: 'ARCE',
  }
}

// Items read from ARCE by --fetch-missing-items, shared by every company (null = failed).
const fetchedItems = new Map<string, TenderMatchData | null>()

/** --fetch-missing-items: fill the tenders without items from ARCE, without writing the base. */
async function fillMissingItems(
  list: NormalizedTender[],
  data: Map<string, TenderMatchData>,
  generic: Map<string, TenderItemsForMatch>
): Promise<{ fetched: number; failed: number }> {
  const missing = list.filter((t) => t.tenderId && (data.get(t.tenderId)?.itemNames.length ?? 0) === 0)
  const toFetch = missing.filter((t) => !fetchedItems.has(t.tenderId))
  await forEachConcurrent(toFetch, ENRICH_CONCURRENCY, async (tender) => {
    try {
      const detail = await fetchCallViewWithRetry(tender.tenderId)
      fetchedItems.set(tender.tenderId, {
        itemNames: detail.tenderItems.map((item) => item.name).filter(Boolean),
        articleCodes: detail.articleCodes,
        objectDescription: detail.objectDescription,
      })
    } catch {
      fetchedItems.set(tender.tenderId, null)
    }
  })
  let fetched = 0
  let failed = 0
  for (const tender of missing) {
    const found = fetchedItems.get(tender.tenderId)
    if (!found) {
      failed++
      continue
    }
    fetched++
    const current = data.get(tender.tenderId)
    data.set(tender.tenderId, { ...found, objectDescription: current?.objectDescription ?? found.objectDescription })
    if (isGenericText(tender.title, tender.description) && (found.itemNames.length > 0 || found.articleCodes.length > 0)) {
      generic.set(tender.tenderId, { itemNames: found.itemNames, articleCodes: found.articleCodes })
    }
  }
  return { fetched, failed }
}

async function main(): Promise<void> {
  const days = Number.parseInt(arg('--days') ?? '7', 10) || 7
  const companyId = arg('--company')
  const withTriage = process.argv.includes('--with-triage')
  const proposed = arg('--keywords') === 'proposed'
  const fetchMissing = process.argv.includes('--fetch-missing-items')
  const watch = (arg('--watch') ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  const watchFound = new Set<string>()
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000)

  const runs = await prisma.run.findMany({
    where: { kind: 'pipeline', startedAt: { gte: since }, ...(companyId ? { companyId } : {}) },
    select: { id: true, companyId: true },
  })
  const companyIds = [...new Set(runs.map((r) => r.companyId))]
  const companies: ReplayCompany[] = await prisma.companyConfig.findMany({
    where: { id: { in: companyIds } },
    orderBy: { companyName: 'asc' },
    select: {
      id: true,
      companyName: true,
      description: true,
      capabilities: true,
      relevantKeywords: true,
      excludedKeywords: true,
      excludedProducts: true,
      catalogArticleIds: true,
    },
  })
  console.log(
    `[CRIBA-REPLAY] ${days} días desde ${since.toISOString().slice(0, 10)} — ${companies.length} empresa(s), ${runs.length} corrida(s)` +
      `${proposed ? ' — keywords PROPUESTAS (Parte 5)' : ''}${withTriage ? ' — con triage' : ''}${fetchMissing ? ' — ítems faltantes leídos de ARCE' : ''} — no se escribe nada`
  )

  const triage = { ...triageConfig(), enabled: true, maxPromoted: 10_000 }
  let triageEstimate = 0
  let triageCost = 0
  let regenCost = 0
  for (const company of companies) {
    const runIds = runs.filter((r) => r.companyId === company.id).map((r) => r.id)
    const raws = await prisma.rawPublication.findMany({
      where: { runId: { in: runIds } },
      orderBy: { createdAt: 'desc' },
      select: { tenderId: true, normalized: true },
    })
    // One row per tender (its latest appearance).
    const tenders = new Map<string, NormalizedTender>()
    for (const raw of raws) {
      if (tenders.has(raw.tenderId)) continue
      const tender = asTender(raw.normalized)
      if (tender) tenders.set(raw.tenderId, tender)
    }
    const list = [...tenders.values()]
    const [data, generic] = await Promise.all([loadTenderMatchData(list), loadGenericTenderItems(list)])
    const withItemsBefore = list.filter((t) => (data.get(t.tenderId)?.itemNames.length ?? 0) > 0).length
    const filled = fetchMissing ? await fillMissingItems(list, data, generic) : null
    const rows: ReplayRow[] = list.map((tender) => ({ tender, data: data.get(tender.tenderId), genericItems: generic.get(tender.tenderId) }))
    const withItems = rows.filter((r) => (r.data?.itemNames.length ?? 0) > 0).length

    let keywords = company.relevantKeywords
    let exclusions = company.excludedKeywords
    if (proposed) {
      // Every suggestion accepted, as companies:regen-keywords --apply would do.
      const proposal = await proposeKeywords(company)
      regenCost += proposal.costUsd
      const current = { keywords: company.relevantKeywords, exclusions: company.excludedKeywords }
      const suggestions = suggestKeywordChanges(current, proposal)
      const next = applyKeywordSuggestions(current, {
        add: suggestions.add,
        remove: suggestions.remove.map((r) => r.term),
        addExclusions: suggestions.addExclusions,
      })
      keywords = next.keywords
      exclusions = next.exclusions
    }
    const result = compareFilters(company, rows, keywords, exclusions)

    console.log(`\n=== ${company.companyName} (${company.id})`)
    console.log(
      `Llamados tras fecha: ${result.total} (con ítems en la base: ${withItemsBefore}` +
        `${filled ? `; con ítems tras leer ARCE: ${withItems}, lecturas fallidas: ${filled.failed}` : ''})`
    )
    console.log(`Filtro viejo: ${result.oldPassed} · Filtro nuevo: ${result.newPassed} (+${result.gained.length} / -${result.lost.length})`)
    console.log(`Candidatos nuevos (${result.gained.length}):`)
    for (const e of result.gained) console.log(entryLine('+', e, e.newHit ?? ''))
    console.log(`Se pierden (${result.lost.length}):`)
    for (const e of result.lost) console.log(entryLine('-', e, `antes "${e.oldKeyword}"${e.newExclusion ? `; ahora ${e.newExclusion}` : ''}`))
    console.log(`Excluidos por las exclusiones de Configuración (${result.ownExcluded.length}):`)
    for (const e of result.ownExcluded) console.log(entryLine('-', e, `${e.newExclusion ?? ''}${e.newHit ? ` (pasaba por ${e.newHit})` : ''}`))

    const triageReasons = new Map<string, string>()
    if (withTriage && result.triageCandidates.length > 0) {
      const candidates = result.triageCandidates.map((r) => ({ tender: r.tender, data: r.data }))
      const estimate = estimateTriage(company, candidates, triage.model)
      triageEstimate += estimate.costUsd
      console.log(`Triage: ${candidates.length} candidatos en ${estimate.batches} tanda(s) — costo estimado USD ${estimate.costUsd.toFixed(4)} (${triage.model})`)
      const outcome = await runTriage(company, candidates, triage)
      triageCost += outcome.costUsd
      const flagged = [...outcome.promoted, ...outcome.overCap]
      console.log(`Triage: costo real USD ${outcome.costUsd.toFixed(4)} (in=${outcome.usage.inputTokens} out=${outcome.usage.outputTokens}), tandas fallidas ${outcome.failedBatches}`)
      console.log(`Promovidos por triage (${flagged.length}):`)
      for (const { candidate, score, reason } of flagged) {
        const why = `score ${score} — ${reason}`
        triageReasons.set(candidate.tender.tenderId, why)
        const entry = result.byTenderId.get(candidate.tender.tenderId)
        console.log(entry ? entryLine('+', entry, `triage: ${why}`) : `  + ${triageLine(0, candidate)}`)
      }
      console.log(`Total con triage: ${result.newPassed + flagged.length}`)
    }
    if (watch.length > 0) {
      const seen = watch.filter((id) => result.byTenderId.has(id))
      if (seen.length > 0) console.log('Seguimiento:')
      for (const id of seen) {
        watchFound.add(id)
        console.log(watchLine(id, result.byTenderId.get(id), triageReasons.get(id)))
      }
    }
  }
  const missing = watch.filter((id) => !watchFound.has(id))
  if (missing.length > 0) console.log(`\n[CRIBA-REPLAY] seguimiento sin datos en estos días: ${missing.join(', ')}`)
  if (withTriage) console.log(`\n[CRIBA-REPLAY] triage: estimado USD ${triageEstimate.toFixed(4)} · real USD ${triageCost.toFixed(4)} (${days} días)`)
  if (proposed) console.log(`[CRIBA-REPLAY] keywords propuestas: USD ${regenCost.toFixed(4)}`)
}

runUnscoped('script: criba:replay reads the raw publications of every company (read-only)', main)
  .catch((error: unknown) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
