import 'dotenv/config'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { prisma } from '../db/prisma'
import { runUnscoped } from '../db/unscoped'
import { delay } from '../scraper/fetch-arce'
import { OPEN_STATUSES } from '../opportunities/active'
import { arceTenderId } from '../opportunities/closing-evidence'
import { generateTenderConditions, listTenderDocuments, readTenderDocuments, tokensText } from '../tender-conditions/generate'
import {
  ESTIMATED_OUTPUT_TOKENS,
  estimateInputTokens,
  parseIdList,
  parseLimit,
  planConditionsBackfill,
} from '../tender-conditions/backfill'

/**
 * Backfill of the shared pliego conditions (tender_conditions).
 *
 * Which calls (env):
 *  - ONLY_OPEN=1 (default): calls of OPEN opportunities; ONLY_OPEN=0: of every
 *    opportunity. Calls with READY / NO_DOCUMENTS conditions of the current
 *    schema version are skipped;
 *  - IDS=1389707,1383180: only those calls (regenerated even when READY);
 *  - FORCE=1: also NO_DOCUMENTS rows and FAILED rows out of attempts, whose
 *    attempts start over (APPLY=1);
 *  - LIMIT=N: at most N calls (default 20).
 * Dry-run by default: lists the calls, their documents (from the cached detail
 * page, nothing downloaded) and a token estimate. APPLY=1 generates them one
 * by one (PACE_MS between calls, default 3000).
 * SAVE_TEXT=<dir> downloads each call's documents and writes their extracted
 * text there (also in dry-run) — the way to capture a real pliego as a test
 * fixture.
 *
 * Usage: npm run conditions:backfill                    (dry-run, 20 open calls)
 *        APPLY=1 LIMIT=50 npm run conditions:backfill   (generate)
 *        IDS=1389707 SAVE_TEXT=/tmp/pliegos npm run conditions:backfill
 *        IDS=1389707,1373339 FORCE=1 APPLY=1 npm run conditions:backfill  (re-run failed ones)
 */

async function main(): Promise<void> {
  const apply = process.env.APPLY === '1'
  const onlyOpen = process.env.ONLY_OPEN !== '0'
  const ids = parseIdList(process.env.IDS)
  const limit = parseLimit(process.env.LIMIT)
  const pace = Number(process.env.PACE_MS) > 0 ? Number(process.env.PACE_MS) : 3000
  const saveDir = process.env.SAVE_TEXT?.trim() || null
  const force = process.env.FORCE === '1'

  const opportunities = await runUnscoped('backfill of the shared tender conditions', () =>
    prisma.opportunity.findMany({
      where: onlyOpen ? { status: { in: OPEN_STATUSES } } : {},
      select: { externalId: true, opportunityId: true, pliegoText: true },
      orderBy: { createdAt: 'desc' },
    })
  )
  const candidates = opportunities.map(arceTenderId)
  const pool = ids ?? [...new Set(candidates)]
  const [known, existing] = await Promise.all([
    prisma.globalTender.findMany({ where: { tenderId: { in: pool } }, select: { tenderId: true } }),
    prisma.tenderConditions.findMany({
      where: { globalTenderId: { in: pool } },
      select: { globalTenderId: true, status: true, schemaVersion: true, attempts: true },
    }),
  ])
  const plan = planConditionsBackfill({
    candidates,
    known: new Set(known.map((t) => t.tenderId)),
    existing: new Map(existing.map((r) => [r.globalTenderId, r])),
    ids,
    limit,
    force,
  })
  const pliegoChars = new Map<string, number>()
  for (const o of opportunities) {
    if (o.pliegoText) pliegoChars.set(arceTenderId(o), o.pliegoText.length)
  }

  console.log(
    `[CONDICIONES] ${apply ? 'APLICANDO' : 'DRY-RUN'} — ${plan.take.length} llamado(s) (${onlyOpen ? 'solo abiertos' : 'todos'}${
      ids ? `, IDS=${ids.join(',')}` : ''
    }${force ? ', FORCE' : ''}, LIMIT=${limit}); ya listos: ${plan.skippedReady}; sin pliego o sin intentos (FORCE=1 para incluirlos): ${plan.skippedSettled}; sin global_tenders: ${plan.unknown}`
  )

  let estimatedIn = 0
  const totals = { READY: 0, NO_DOCUMENTS: 0, FAILED: 0, UNCHANGED: 0, inputTokens: 0, outputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0, warnings: 0 }
  for (const [i, tenderId] of plan.take.entries()) {
    const tender = await prisma.globalTender.findUnique({ where: { tenderId }, select: { title: true, detailHtml: true } })
    const docs = await listTenderDocuments(tenderId, tender?.detailHtml ?? null)
    const estimate = estimateInputTokens(pliegoChars.get(tenderId) ?? null)
    estimatedIn += estimate
    console.log(
      `\n${i + 1}. ${tenderId} — ${(tender?.title ?? '').slice(0, 90)}\n   documentos: ${
        docs.map((d) => d.name).join(', ') || 'ninguno en la página guardada'
      }\n   estimación: ~${estimate} tokens de entrada + ~${ESTIMATED_OUTPUT_TOKENS} de salida`
    )

    if (saveDir) {
      const reads = await readTenderDocuments(docs)
      mkdirSync(join(saveDir, tenderId), { recursive: true })
      let saved = 0
      for (const read of reads) {
        if (read.kind === 'ok') {
          writeFileSync(join(saveDir, tenderId, `${read.doc.name}.txt`), read.doc.text)
          saved++
        } else {
          console.log(`   ${read.name}: ${read.kind === 'network' ? `error de descarga — ${read.error}` : `sin texto (${read.reason})`}`)
        }
      }
      console.log(`   texto guardado en ${join(saveDir, tenderId)} (${saved} documento(s) legibles)`)
    }

    if (apply) {
      if (force) {
        // Exhausted FAILED / NO_DOCUMENTS rows start over.
        await prisma.tenderConditions.updateMany({
          where: { globalTenderId: tenderId, status: { in: ['FAILED', 'NO_DOCUMENTS'] } },
          data: { attempts: 0 },
        })
      }
      const run = await generateTenderConditions(tenderId, { force: ids !== null || force })
      const { outcome } = run
      totals[outcome]++
      // Every model call of this run, also failed and repair ones (same figure as the generation log).
      totals.inputTokens += run.inputTokens
      totals.outputTokens += run.outputTokens
      totals.cacheWriteTokens += run.cacheWriteTokens
      totals.cacheReadTokens += run.cacheReadTokens
      const row = await prisma.tenderConditions.findUnique({
        where: { globalTenderId: tenderId },
        select: { error: true },
      })
      console.log(`   → ${outcome} (${tokensText(run)})${outcome === 'FAILED' && row?.error ? `: ${row.error.slice(0, 300)}` : ''}`)
      if (outcome === 'READY' && row?.error?.startsWith('warnings:')) {
        const warnings = row.error.slice('warnings:'.length).split(' | ').map((w) => w.trim())
        totals.warnings += warnings.length
        for (const w of warnings) console.log(`     aviso: ${w}`)
      }
    }
    if ((apply || saveDir) && i < plan.take.length - 1) await delay(pace)
  }

  if (apply) {
    console.log(
      `\n[CONDICIONES] Listo: ${totals.READY} generadas, ${totals.UNCHANGED} sin cambios, ${totals.NO_DOCUMENTS} sin pliego legible, ${totals.FAILED} fallidas, ${totals.warnings} aviso(s) — ${tokensText(totals)}.`
    )
  } else {
    console.log(
      `\n[CONDICIONES] Estimación total: ~${estimatedIn} tokens de entrada + ~${
        ESTIMATED_OUTPUT_TOKENS * plan.take.length
      } de salida. Para generar: APPLY=1 npm run conditions:backfill`
    )
  }
}

main()
  .catch((error: unknown) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
