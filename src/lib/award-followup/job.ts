import { prisma } from '@/lib/db/prisma'
import { runUnscoped } from '@/lib/db/unscoped'
import { arceTenderId } from '@/lib/opportunities/closing-evidence'
import { normalize } from '@/lib/pipeline/normalizer'
import type { RssItem } from '@/lib/pipeline/fetcher'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { delay, INTER_REQUEST_DELAY_MS, readDetailHtml } from '@/lib/pipeline/global-ingestion'
import { fetchArceRead } from '@/lib/scraper/fetch-arce'
import { sendAdminMailOnce, sixHourSlot } from '@/lib/email/admin-alert'
import { electronicOpening, findOpeningRecord, type OpeningSearch } from './acta-source'
import { adjudicationState } from '@/lib/scraper/arce-parser'
import { applyAward, awardRowsOf, saveAwardLines } from './results'
import { applyOfferers, followUpTag, opportunitiesOnTender, saveOfferers } from './offerers'
import type { AwardLineRow } from './award'
import {
  awardStatusOf,
  isFinalAwardStatus,
  type AwardStatus,
  dueFollowUps,
  FOLLOW_UP_STATUSES,
  MANUAL_FOLLOW_UP_SOURCE,
  followUpLogLine,
  followUpUntilFor,
  latestClosing,
  nothingReadable,
  readProblem,
  type FollowUpTally,
  type FollowUpReason,
  type FollowUpTenderState,
} from './selection'

// MKT3a: the daily follow-up of calls after their closing (public ARCE data
// only). Each due call's detail page is read through the shared daily HTML
// cache, paced like the rest of the ARCE traffic; a call the RSS republished
// since our last look is re-read fresh. System code across every company.

const ARCE_DETAIL_BASE = 'https://www.comprasestatales.gub.uy/consultas/detalle/id'
// Feeds refreshed within this window count as "today's" RSS.
const RSS_WINDOW_MS = 26 * 60 * 60 * 1000

/** How the job runs: a dry run writes nothing (only the shared HTML cache); `only` checks these calls now, whatever the cadence. */
export interface FollowUpOptions {
  dryRun?: boolean
  only?: readonly string[]
  /** Log, per call, the page read, its Aclaraciones entries, documents and each candidate's verdict. */
  debug?: boolean
  /** Read the call pages from ARCE, never from the day's cache. */
  noCache?: boolean
  /** Save each call page read as <dir>/tender-<id>-detalle.html (and its "Apertura electrónica" page, if that button is a link). */
  saveHtmlDir?: string | null
}

/** A call to check now. */
interface Check {
  tenderId: string
  closing: Date | null
  reason: FollowUpReason | 'manual'
}

export type FollowUpCounts = FollowUpTally

let running = false

function stamp(date: Date | null): string {
  return date ? date.toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : 'sin fecha'
}

/** "red", "caché del 2026-12-13 16:30 UTC", "caché vieja del … (ARCE no respondió: …)". */
function pageOrigin(page: { source: string; cachedAt: Date | null; error: string | null }): string {
  if (page.source === 'network') return 'leída de la red'
  if (page.source === 'cache') return `de la caché del día (${stamp(page.cachedAt)})`
  if (page.source === 'stale') return `de una caché vieja (${stamp(page.cachedAt)}): ARCE no respondió (${page.error})`
  return `sin página: ARCE no respondió (${page.error})`
}

async function saveHtml(dir: string, tenderId: string, html: string, debug: (line: string) => void): Promise<void> {
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `tender-${tenderId}-detalle.html`)
  writeFileSync(file, html)
  debug(`HTML guardado en ${file}`)
  const electronic = electronicOpening(html)?.url ?? null
  if (electronic) {
    const read = await fetchArceRead(electronic)
    if (read.html !== null) {
      const target = join(dir, `tender-${tenderId}-apertura-electronica.html`)
      writeFileSync(target, read.html)
      debug(`"Apertura electrónica" (${electronic}) guardada en ${target}`)
    } else {
      debug(`"Apertura electrónica" (${electronic}) no se pudo leer: ${read.error}`)
    }
  }
}

/** --debug: the page's Aclaraciones entries, documents, candidates and every download's verdict. */
function debugSearch(search: OpeningSearch, debug: (line: string) => void, html: string): void {
  const electronic = electronicOpening(html)
  const note = electronic?.note ? ` («${electronic.note}»)` : ''
  debug(`"Apertura electrónica": ${!electronic ? 'sin botón' : electronic.url ? `enlace a ${electronic.url}${note}` : `botón sin enlace${note}`}`)
  debug(`Aclaraciones: ${search.aclaraciones.length} entrada(s)`)
  for (const e of search.aclaraciones) debug(`  ${e.date ?? 'sin fecha'} · «${e.text}» · ${e.url ?? 'sin archivo'}`)
  debug(`Documentos con enlace: ${search.links.length}`)
  for (const d of search.links) debug(`  ${d.name} · ${d.url}`)
  debug(`Candidatos a acta: ${search.candidates.length}`)
  for (const c of search.candidates) {
    debug(`  ${c.name} · vía ${c.via}${c.entry ? ` · entrada ${c.entry.date ?? ''} «${c.entry.text}»` : ''} · tipo COND ${c.condKind ?? '—'} · ${c.url}`)
  }
  for (const r of search.reads) {
    const size = r.bytes === null ? 'no descargado' : `${r.bytes} bytes`
    debug(`  descarga ${r.candidate.name}: ${size}${r.error ? ` (${r.error})` : ''} · contenido ${r.contentKind ?? '—'} · ${r.offerers} oferentes · ${r.taken ? 'TOMADO' : 'descartado'}: ${r.reason}`)
  }
  const unread = search.candidates.length - search.reads.length
  if (unread > 0) debug(`  ${unread} candidato(s) sin descargar: el acta ya se encontró antes`)
}

/** Latest publication instant of each call in the feeds fetched within the window (real instants). */
export function rssPublications(feeds: readonly { items: readonly RssItem[] }[]): Map<string, Date> {
  const out = new Map<string, Date>()
  for (const feed of feeds) {
    for (const item of feed.items) {
      const tender = normalize(item)
      if (!tender.tenderId || !tender.publicationDate) continue
      const prev = out.get(tender.tenderId)
      if (!prev || tender.publicationDate.getTime() > prev.getTime()) out.set(tender.tenderId, tender.publicationDate)
    }
  }
  return out
}

async function loadRssPublications(now: Date): Promise<Map<string, Date>> {
  const rows = await prisma.feedCache.findMany({
    where: { lastFetchedAt: { gte: new Date(now.getTime() - RSS_WINDOW_MS) } },
    select: { itemsJson: true },
  })
  return rssPublications(
    rows.map((r) => ({ items: Array.isArray(r.itemsJson) ? (r.itemsJson as unknown as RssItem[]) : [] }))
  )
}

/** Check one due call: read its page and store what ARCE shows (or, in a dry run, log it). */
async function checkTender(
  due: Check,
  previous: FollowUpTenderState | undefined,
  rssAt: Date | null,
  now: Date,
  options: FollowUpOptions
) {
  const dryRun = options.dryRun === true
  const tag = followUpTag(dryRun)
  const debug = (line: string) => {
    if (options.debug) console.log(`${tag}[DEBUG] ${due.tenderId}: ${line}`)
  }
  const pageUrl = `${ARCE_DETAIL_BASE}/${due.tenderId}`
  const page = await readDetailHtml(due.tenderId, pageUrl, now, {
    freshAfter: options.noCache ? now : due.reason === 'rss' ? rssAt : null,
  })
  debug(`página ${pageUrl} — ${pageOrigin(page)}`)
  // A page that could not be read (or only an old copy of it) is an error, never
  // "no news": nothing is decided and the call is retried next run.
  const pageProblem = readProblem(page)
  const html = page.html
  if (pageProblem || html === null) {
    const cause = pageProblem ?? 'sin página'
    console.warn(`${tag} ${due.tenderId}: no se pudo leer ARCE (${cause})`)
    return { readError: cause, newActa: false, newAward: false }
  }
  if (options.saveHtmlDir) await saveHtml(options.saveHtmlDir, due.tenderId, html, debug)

  // Opening record: looked for until found (then read from the shared table),
  // and applied to every company's opportunity on each check — a company that
  // loads its RUT later is confirmed on the next one.
  let newActa = false
  let offerers: { rut: string }[] = await prisma.tenderOfferer.findMany({
    where: { globalTenderId: due.tenderId },
    select: { rut: true },
  })
  if (offerers.length === 0) {
    const search = await findOpeningRecord(due.tenderId, html)
    if (options.debug) debugSearch(search, debug, html)
    // A candidate that could not be downloaded may be the record: retry next run.
    const searchProblem = readProblem(page, search)
    if (searchProblem) {
      console.warn(`${tag} ${due.tenderId}: no se pudo leer ARCE (${searchProblem})`)
      return { readError: searchProblem, newActa: false, newAward: false }
    }
    const found = search.found
    if (found) {
      if (dryRun) {
        const opened = found.record.openedAt ? found.record.openedAt.toISOString().slice(0, 16).replace('T', ' ') : 'sin fecha'
        console.log(`${tag} ${due.tenderId}: acta ${found.documentName} (${opened}), ${found.record.offerers.length} oferentes:`)
        for (const o of found.record.offerers) console.log(`${tag}   RUT ${o.rut} ${o.name}`)
        newActa = true
      } else {
        newActa = (await saveOfferers(due.tenderId, found.record, found.documentName)) > 0
      }
      offerers = found.record.offerers
    } else if (dryRun) {
      console.log(`${tag} ${due.tenderId}: todavía sin acta de apertura entre los documentos`)
    }
  } else if (dryRun) {
    console.log(`${tag} ${due.tenderId}: acta ya guardada, ${offerers.length} oferentes`)
  }
  const opportunities = await opportunitiesOnTender(due.tenderId)
  await applyOfferers(due.tenderId, opportunities, { dryRun, offerers })

  // Adjudication: who won each item (shared), then each bidding company's outcome.
  const awardStatus = awardStatusOf(adjudicationState(html))
  if (awardStatus) {
    const lines = dryRun ? awardRowsOf(html) : await saveAwardLines(due.tenderId, html)
    if (dryRun) {
      console.log(`${tag} ${due.tenderId}: ${awardStatus}, ${lines.length} líneas adjudicadas`)
      for (const l of lines) console.log(`${tag}   ítem ${l.itemNumber}: ${l.supplierName} ${l.supplierRut ?? ''} ${l.unitPriceNoTax ?? '—'} ${l.currency ?? ''}`)
    }
    await applyAward(due.tenderId, awardStatus, lines, opportunities, { dryRun, offerers })
  } else if (dryRun) {
    console.log(`${tag} ${due.tenderId}: sin adjudicación publicada`)
  }
  if (!dryRun) {
    await prisma.globalTender.update({
      where: { tenderId: due.tenderId },
      data: {
        awardCheckedAt: now,
        ...(due.closing ? { followUpUntil: followUpUntilFor(due.closing) } : {}),
        ...(awardStatus ? { awardStatus } : {}),
      },
    })
  }
  return { readError: null, newActa, newAward: awardStatus !== null && !previous?.awardStatus }
}

async function followUp(now: Date, options: FollowUpOptions): Promise<FollowUpCounts> {
  const opportunities = await prisma.opportunity.findMany({
    where: {
      OR: [
        { status: { in: FOLLOW_UP_STATUSES } },
        { quoteLines: { some: {} } },
        { requirementChecks: { some: {} } },
        // OPP-MANUAL: a call the user added by hand is worked, even NUEVA.
        { source: MANUAL_FOLLOW_UP_SOURCE, status: { not: 'DESESTIMADA' as const } },
      ],
    },
    select: {
      externalId: true,
      opportunityId: true,
      status: true,
      source: true,
      closingDate: true,
      _count: { select: { quoteLines: true, requirementChecks: true } },
    },
  })
  const candidates = opportunities.map((o) => ({
    tenderId: arceTenderId(o),
    status: o.status,
    source: o.source,
    closingDate: o.closingDate,
    quoteLines: o._count.quoteLines,
    requirementChecks: o._count.requirementChecks,
  }))
  const ids = [...new Set(candidates.map((c) => c.tenderId))]
  const tenderRows = await prisma.globalTender.findMany({
    where: { tenderId: { in: ids } },
    select: { tenderId: true, awardStatus: true, awardCheckedAt: true },
  })
  const tenders = new Map(tenderRows.map((t) => [t.tenderId, t]))
  const rss = await loadRssPublications(now)
  // Named calls are checked now, whatever the cadence (anchored to their latest closing, if any).
  const due: Check[] = options.only?.length
    ? options.only.map((tenderId) => ({
        tenderId,
        closing: latestClosing(candidates.filter((c) => c.tenderId === tenderId).map((c) => c.closingDate)),
        reason: 'manual' as const,
      }))
    : dueFollowUps(candidates, tenders, rss, now)

  const counts: FollowUpCounts = { checked: 0, readErrors: 0, newActas: 0, newAwards: 0 }
  let firstError: string | null = null
  for (let i = 0; i < due.length; i++) {
    try {
      const result = await checkTender(due[i], tenders.get(due[i].tenderId), rss.get(due[i].tenderId) ?? null, now, options)
      counts.checked++
      if (result.readError) {
        counts.readErrors++
        firstError = firstError ?? `${due[i].tenderId}: ${result.readError}`
      }
      if (result.newActa) counts.newActas++
      if (result.newAward) counts.newAwards++
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error(`[CRIBAL][SEGUIMIENTO] ${due[i].tenderId}: ${message}`)
    }
    if (i < due.length - 1) await delay(INTER_REQUEST_DELAY_MS)
  }
  // Nothing could be read: tell the admin (at most once per 6 hours; not in a dry run).
  if (nothingReadable(counts)) {
    const lines = [
      `El seguimiento de llamados cerrados no pudo leer ARCE: ${counts.readErrors} de ${counts.checked} llamados con error de lectura.`,
      `Primer error: ${firstError ?? 'desconocido'}`,
      'Los llamados se reintentan en la próxima corrida (no avanzan). Revisá la conexión con npm run arce:health.',
    ]
    if (options.dryRun) console.warn(`${followUpTag(true)} ${lines[0]} (en prueba no se avisa al administrador)`)
    else {
      await sendAdminMailOnce(`${sixHourSlot(now)}:award_followup_unreadable`, 'Cribal: el seguimiento no pudo leer ARCE', lines).catch(
        (error: unknown) => console.error(`[CRIBAL][SEGUIMIENTO] Aviso al administrador falló: ${error instanceof Error ? error.message : String(error)}`)
      )
    }
  }
  return counts
}

/**
 * OPP-MANUAL2: read and store one call's published results now (opening
 * record, adjudication; shared tables), as the daily job does, and apply them
 * to the opportunities already on it. Used when a company adds a closed call
 * by hand, BEFORE its opportunity exists, so a result already published is not
 * "news" for its digest. Never throws.
 */
export async function storeTenderResultsNow(tenderId: string, now: Date = new Date()): Promise<void> {
  try {
    await runUnscoped('manual addition of a closed call: its public results (system code)', () =>
      checkTender({ tenderId, closing: null, reason: 'manual' }, undefined, null, now, {})
    )
  } catch (error) {
    console.error(`[CRIBAL][SEGUIMIENTO] ${tenderId}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/**
 * OPP-MANUAL2: apply a call's STORED results (no ARCE read) to the
 * opportunities on it: the opening record, then the adjudication (the outcome
 * of a company that bid). Never throws.
 */
export async function applyStoredTenderResults(tenderId: string): Promise<void> {
  try {
    await runUnscoped('manual addition of a closed call: apply its stored results (system code)', async () => {
      const [tender, lineRows, opportunities] = await Promise.all([
        prisma.globalTender.findUnique({ where: { tenderId }, select: { awardStatus: true } }),
        prisma.tenderAwardLine.findMany({ where: { globalTenderId: tenderId } }),
        opportunitiesOnTender(tenderId),
      ])
      await applyOfferers(tenderId, opportunities)
      const stored = tender?.awardStatus ?? null
      if (!isFinalAwardStatus(stored)) return
      const awardStatus = stored as AwardStatus
      const lines: AwardLineRow[] = lineRows.map((l) => ({
        itemNumber: l.itemNumber,
        articleCode: l.articleCode,
        supplierName: l.supplierName,
        supplierRut: l.supplierRut,
        unitPriceNoTax: l.unitPriceNoTax === null ? null : Number(l.unitPriceNoTax),
        currency: l.currency,
        quantity: l.quantity,
        variation: l.variation,
        resolution: l.resolution,
        awardedAt: l.awardedAt,
      }))
      // The statuses may have moved with the opening record: read them again.
      await applyAward(tenderId, awardStatus, lines, await opportunitiesOnTender(tenderId))
    })
  } catch (error) {
    console.error(`[CRIBAL][SEGUIMIENTO] ${tenderId}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** The daily follow-up job (cron + `npm run award:followup`). Never throws. */
export async function runAwardFollowUp(
  now: Date = new Date(),
  options: FollowUpOptions = {}
): Promise<FollowUpCounts | null> {
  if (running) {
    console.log('[CRIBAL][SEGUIMIENTO] Ya hay un seguimiento en curso — se omite')
    return null
  }
  running = true
  try {
    const counts = await runUnscoped('award follow-up: public results of calls companies worked (system code)', () =>
      followUp(now, options)
    )
    console.log(followUpLogLine(counts, followUpTag(options.dryRun)))
    return counts
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[CRIBAL][SEGUIMIENTO] Error en el seguimiento: ${message}`)
    return null
  } finally {
    running = false
  }
}
