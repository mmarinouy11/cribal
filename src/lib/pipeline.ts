import { OpportunityStatus, type Prisma, type Opportunity, type RunTrigger } from '@prisma/client'
import { prisma } from './db/prisma'
import { type RssItem } from './pipeline/fetcher'
import {
  fetchCompanyFeeds,
  loadGenericTenderItems,
  loadTenderMatchData,
  loadClosingFacts,
  runGlobalIngestion,
} from './pipeline/global-ingestion'
import { FAILURE_FEED_URLS } from './pipeline/failed-tenders'
import { normalize, type NormalizedTender } from './pipeline/normalizer'
import { filterByDate } from './pipeline/dateFilter'
import { screenTenders } from './pipeline/screen'
import { pipelineFunnelLine } from './pipeline/funnel-log'
import { runTriage, triageConfig, triageLogLine, triagePromotedReason, triageRejectedReason, type TriageRejection } from './pipeline/triage'
import { applyStageGate, type StageGateResult } from './pipeline/stageGate'
import { parseClosingFromText } from './pipeline/generic-text'
import {
  CLOSED_BEFORE_AI_NOTE,
  closedBeforeAiReason,
  promotionDecision,
  unknownClosingDecision,
  type ClosedBeforeAiReason,
} from './opportunities/closing-evidence'
import { filterDuplicates } from './pipeline/deduplicator'
import { classifyTenders, type ClassificationOutcome } from './pipeline/classifier'
import { getOnboardingExamples } from './actions/onboarding-opportunities'
import { ingestFailedTenders } from './pipeline/failed-tenders'
import { egressIp } from './arce/health'
import { getAccessLevel } from './subscriptions/rules'
import { sendDigest, isOpportunityStillOpen, type NicheDigestItem } from './email/digest'
import { sendAdminFeedsDownAlert, sendAdminAiBillingAlert } from './email/admin-alert'
import { enrichOpportunity, fetchTenderClosing } from './scraper/enricher'
import { delay } from './scraper/fetch-arce'
import { isDueToRun, daysUntilNextRun, effectiveLookbackDays } from './cadence'
import { hasAccessHolders } from './pipeline/access-holders'
import { scopedWhere, systemCompanyScope } from './authz/guards'
import { runUnscoped } from './db/unscoped'
import { isClosingInPast } from './dates'
import { AiServiceError, aiErrorReason } from './ai/errors'
import { enqueueConditionsForNewOpportunities } from './tender-conditions/queue'

// The first full run for a company (no earlier COMPLETED pipeline run) looks back
// over a wide window and caps how many tenders it classifies, prioritising the
// ones closing soonest, so the account starts with the ACTIVE relevant tenders
// instead of whatever happened to be published in the last 24h.
const FIRST_RUN_WINDOW_DAYS = 45
const FIRST_RUN_MAX_TO_CLASSIFY = 60
const CLOSING_CHECK_DELAY_MS = 400

interface PipelineError {
  stage: string
  message: string
}

// Why a run failed, for the admin alert and the dashboard.
export type FailureKind =
  | 'feeds_down'
  | 'ai_billing'
  | 'ai_rate_limit'
  | 'ai_unavailable'
  | 'other'

// Outcome of a single company's run, so the orchestrator can detect a global
// ARCE outage or an AI billing problem and raise one admin alert.
export interface PipelineRunResult {
  status: 'COMPLETED' | 'PARTIAL' | 'FAILED'
  feedsTotal: number
  feedsFailed: number
  allFeedsFailed: boolean
  failureKind?: FailureKind
  errorSummary?: string
}

/** Map a thrown AiServiceError to a run failure kind. */
function aiFailureKind(error: AiServiceError): FailureKind {
  if (error.type === 'billing') return 'ai_billing'
  if (error.type === 'rate_limit') return 'ai_rate_limit'
  return 'ai_unavailable'
}

/** Short, human-readable summary of the failed feeds for logs/UI/email. */
function summarizeFeedFailures(errors: { feed: string; error: string }[]): string {
  return errors.map((e) => `${e.feed}: ${e.error}`).join(' | ')
}

// CRIBA2: tenders the cheap-model triage promoted carry "Triage: promovido —
// <motivo>" in front of whatever reason their later stage records.
const triageNotes = new WeakMap<NormalizedTender, string>()

function withTriageNote(tender: NormalizedTender, reason: string | null): string | null {
  const note = triageNotes.get(tender)
  if (!note) return reason
  return reason ? `${note} · ${reason}` : note
}

/** Persist a RawPublication for a tender, swallowing save errors per item. */
async function saveRawPublication(
  runId: string,
  tender: NormalizedTender,
  rawItem: RssItem | undefined,
  filterResult: string,
  filterReason: string | null
): Promise<string | null> {
  try {
    const created = await prisma.rawPublication.create({
      data: {
        runId,
        tenderId: tender.tenderId,
        rawRssItem: (rawItem ?? {}) as unknown as Prisma.InputJsonValue,
        normalized: tender as unknown as Prisma.InputJsonValue,
        filterResult,
        filterReason: withTriageNote(tender, filterReason),
      },
    })
    return created.id
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(
      `[CRIBAL][RAW] Error guardando RawPublication para ${tender.opportunityId}: ${message}`
    )
    return null
  }
}

/** True when the company has no earlier COMPLETED pipeline run (onboarding runs
 * do not count), i.e. this is its first full run. */
async function isFirstPipelineRun(companyId: string): Promise<boolean> {
  const completed = await prisma.run.count({
    where: { companyId, kind: 'pipeline', status: 'COMPLETED' },
  })
  return completed === 0
}

/**
 * The date window of a company's next run (step 5): 45 days on its first full
 * run, else the gap since its last successful run (lookbackDays at least).
 */
async function companyWindowDays(
  company: { id: string; lastSuccessfulRunAt: Date | null; lookbackDays: number },
  now: Date
): Promise<{ firstRun: boolean; windowDays: number }> {
  const firstRun = await isFirstPipelineRun(company.id)
  return {
    firstRun,
    windowDays: firstRun ? FIRST_RUN_WINDOW_DAYS : effectiveLookbackDays(company.lastSuccessfulRunAt, company.lookbackDays, now),
  }
}

interface ClosedCandidate {
  tender: NormalizedTender
  reason: ClosedBeforeAiReason
}

interface OpenCandidate {
  tender: NormalizedTender
  closingDate: Date | null
}

/**
 * MAIL1.3: before the AI, on every run (not only the first), learn each new
 * candidate's closing/award status — only the ones that passed the keyword and
 * stage gates and are not already known, never the whole feed — and split off
 * the calls already closed with the same rule the digest applies (awarded,
 * closing date past, or undated and published more than 21 days ago). The
 * detail page comes from the shared cache, so the later enrichment of the saved
 * opportunities reuses it.
 */
async function splitClosedBeforeAi(
  tenders: NormalizedTender[],
  now: Date
): Promise<{ open: OpenCandidate[]; closed: ClosedCandidate[] }> {
  const open: OpenCandidate[] = []
  const closed: ClosedCandidate[] = []
  for (const tender of tenders) {
    const info = await fetchTenderClosing(tender.tenderId)
    await delay(CLOSING_CHECK_DELAY_MS)
    const closingDate = info.closingDate ?? parseClosingFromText(`${tender.title} ${tender.description}`)
    const reason = closedBeforeAiReason(
      {
        adjudicated: info.isAdjudicated,
        detailFetched: info.detailFetched,
        closing: closingDate,
        publicationDate: tender.publicationDate,
      },
      now
    )
    if (reason) closed.push({ tender, reason })
    else open.push({ tender, closingDate })
  }
  return { open, closed }
}

/**
 * First-run cap: the still-open tenders are prioritised by nearest closing and
 * capped; the overflow beyond the cap is retried next run. Unknown closing
 * dates go last.
 */
function capFirstRun(open: OpenCandidate[]): { selected: NormalizedTender[]; overflow: NormalizedTender[] } {
  const sorted = [...open].sort((a, b) => {
    if (a.closingDate && b.closingDate) return a.closingDate.getTime() - b.closingDate.getTime()
    if (a.closingDate) return -1
    if (b.closingDate) return 1
    return 0
  })
  return {
    selected: sorted.slice(0, FIRST_RUN_MAX_TO_CLASSIFY).map((o) => o.tender),
    overflow: sorted.slice(FIRST_RUN_MAX_TO_CLASSIFY).map((o) => o.tender),
  }
}

/**
 * Run the full pipeline for a single company: fetch, normalize, filter,
 * classify with Claude, persist opportunities and send the digest email.
 */
/**
 * Run the criba for one company. The pipeline is system code (cron, or a
 * manual trigger already authorized by the caller): it runs unscoped for the
 * tenant guard's rule 2; every query still names its company explicitly.
 */
export async function runPipeline(
  companyId: string,
  options: PipelineOptions = {}
): Promise<PipelineRunResult> {
  return runUnscoped('pipeline: criba of one company (system code)', () =>
    runPipelineForCompany(companyId, options)
  )
}

interface PipelineOptions {
  skipGlobalIngestion?: boolean
  trigger?: RunTrigger
  /** The server's outbound IP, when the caller already knows it (the cron asks once for every company). */
  egressIp?: string | null
}

async function runPipelineForCompany(companyId: string, options: PipelineOptions): Promise<PipelineRunResult> {
  // 1. Load company config.
  const company = await prisma.companyConfig.findUnique({ where: { id: companyId } })
  if (!company) {
    console.error(`[CRIBAL] Empresa ${companyId} no encontrada`)
    return { status: 'FAILED', feedsTotal: 0, feedsFailed: 0, allFeedsFailed: false }
  }

  console.log(`[CRIBAL] Iniciando pipeline para ${company.companyName}...`)

  // System scope: the pipeline selected this company itself (cron / verified
  // manual trigger), so its per-company writes run under a trusted scope.
  const companyScope = systemCompanyScope(company.id, 'pipeline run for its own company')

  // 2. Create the Run record. Direct callers (manual "Correr la criba ahora",
  // admin) default to MANUAL; the cron passes SCHEDULED via runPipelineAllCompanies.
  const run = await prisma.run.create({
    data: { companyId: company.id, status: 'RUNNING', trigger: options.trigger ?? 'MANUAL' },
  })

  const errors: PipelineError[] = []
  // Every run logs the IP it reads ARCE from (Run has no column for it).
  const ip = options.egressIp !== undefined ? options.egressIp : await egressIp()
  console.log(`[CRIBAL] Corrida ${run.id} de ${company.companyName} — IP de salida ${ip ?? 'desconocida'}`)

  try {
    // 2b. Shared ingestion for this company's feeds, unless the caller already
    // ran the global pass (the cron runs it once for all due companies). This is
    // what makes the manual "run now" path go through the same shared ingestion:
    // it populates feed_cache / global_tenders and then the company reads from
    // the global tables. The advisory lock + conditional download mean a recent
    // same-day ingestion of the same families is reused, not re-downloaded.
    if (!options.skipGlobalIngestion) {
      try {
        const { windowDays } = await companyWindowDays(company, new Date())
        await runGlobalIngestion([...company.rssFeeds, ...FAILURE_FEED_URLS], new Date(), {
          enrich: { feeds: company.rssFeeds, windowDays },
        })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        console.error(`[CRIBAL][INGEST] Ingesta por empresa falló (se continúa): ${message}`)
      }
    }

    // 3. Fetch RSS feeds. Served from the shared cache the ingestion just filled
    // (so several companies share one download per feed); otherwise fetched
    // directly with the normal retries.
    const { items, errors: fetchErrors, feedStatuses } = await fetchCompanyFeeds(company.rssFeeds)
    for (const fetchError of fetchErrors) {
      errors.push({ stage: 'fetch', message: `${fetchError.feed}: ${fetchError.error}` })
    }

    const feedsTotal = company.rssFeeds.length
    const feedsFailed = feedStatuses.filter((f) => !f.ok).length
    const allFeedsFailed = feedsTotal > 0 && feedsFailed === feedsTotal
    const someFeedsFailed = feedsFailed > 0 && !allFeedsFailed

    await prisma.run.update({
      where: { id: run.id },
      data: {
        feedsChecked: company.rssFeeds.length,
        rawItemsFound: items.length,
        errors: errors as unknown as Prisma.InputJsonValue,
      },
    })

    // 3b. All feeds down → ARCE could not be read. Mark the run FAILED, do NOT
    // advance lastSuccessfulRunAt (so the next run retries and the search window
    // keeps widening), send NO digest (never a "0 nuevas" e-mail), and report it
    // to the caller, which tells ADMIN_ALERT_EMAIL.
    if (allFeedsFailed) {
      const errorSummary = `IP de salida ${ip ?? 'desconocida'} — ${summarizeFeedFailures(fetchErrors)}`.slice(0, 500)
      console.error(
        `[CRIBAL] ARCE no respondió para ${company.companyName} — ${feedsFailed}/${feedsTotal} feeds caídos`
      )
      await prisma.run.update({
        where: { id: run.id },
        data: {
          status: 'FAILED',
          finishedAt: new Date(),
          failureReason: 'ARCE no respondió',
          failureDetail: errorSummary,
          errors: errors as unknown as Prisma.InputJsonValue,
        },
      })
      return {
        status: 'FAILED',
        feedsTotal,
        feedsFailed,
        allFeedsFailed: true,
        failureKind: 'feeds_down',
        errorSummary,
      }
    }

    // 4. Normalize. Keep the raw item alongside so RawPublication can store it.
    const rawByOpportunityId = new Map<string, RssItem>()
    const normalizedTenders: NormalizedTender[] = []
    for (const item of items) {
      const tender = normalize(item)
      normalizedTenders.push(tender)
      if (!rawByOpportunityId.has(tender.opportunityId)) {
        rawByOpportunityId.set(tender.opportunityId, item)
      }
    }

    // 5. Date filter. The first full run uses a wide 45-day window so a new
    // account starts with the ACTIVE relevant tenders (not just whatever was
    // published in the last 24h). Later runs widen the window to cover the gap
    // since the last successful run (capped at 30 days), not just lookbackDays.
    const { firstRun, windowDays } = await companyWindowDays(company, new Date())
    if (firstRun) {
      console.log(`[CRIBAL][PIPELINE] primera corrida: ventana ${FIRST_RUN_WINDOW_DAYS} días`)
    }
    const afterDate = filterByDate(normalizedTenders, windowDays)
    await prisma.run.update({
      where: { id: run.id },
      data: { itemsAfterDateFilter: afterDate.length },
    })

    // 6. Deduplicate within the current run by tenderId.
    const seenTenderIds = new Set<string>()
    const dedupedInRun: NormalizedTender[] = []
    for (const tender of afterDate) {
      const key = tender.tenderId || tender.opportunityId
      if (seenTenderIds.has(key)) continue
      seenTenderIds.add(key)
      dedupedInRun.push(tender)
    }

    // 7. Screening (CRIBA2.3 order): CLOSED → exclusions → keywords → triage.
    // Searched in the object — title without the procedure/buyer header, the
    // detail object and the RSS description — and in the item names the shared
    // ingestion stored on global_tenders (it runs before the per-company criba),
    // never in the buyer or the procedure type. The closed check reads the award
    // status and the cached detail page the ingestion left there (no network);
    // a call without that data is not dropped here — the pre-AI check (7d-bis)
    // looks again. The generic-tender items still go to the classifier.
    const screenNow = new Date()
    const genericItems = await loadGenericTenderItems(dedupedInRun)
    const matchData = await loadTenderMatchData(dedupedInRun)
    const closingFactsById = await loadClosingFacts(dedupedInRun, screenNow)
    const withItems = dedupedInRun.filter((t) => (matchData.get(t.tenderId)?.itemNames.length ?? 0) > 0).length
    console.log(
      `[CRIBAL][KEYWORDS] empresa=${company.companyName} con_items=${withItems}/${dedupedInRun.length} (${dedupedInRun.length > 0 ? Math.round((withItems * 100) / dedupedInRun.length) : 0}%) con_ficha=${closingFactsById.size}/${dedupedInRun.length}`
    )
    const knownIds = new Set(
      dedupedInRun.length > 0
        ? (
            await prisma.opportunity.findMany({
              where: { companyId: company.id, opportunityId: { in: dedupedInRun.map((t) => t.opportunityId) } },
              select: { opportunityId: true },
            })
          ).map((o) => o.opportunityId)
        : []
    )
    const screen = screenTenders({
      tenders: dedupedInRun,
      company,
      closingFacts: closingFactsById,
      matchData,
      knownOpportunityIds: knownIds,
      now: screenNow,
    })

    // 7a. Closed calls: audited, never reach the exclusions, keywords or triage.
    for (const { tender, reason } of screen.closed) {
      await saveRawPublication(
        run.id,
        tender,
        rawByOpportunityId.get(tender.opportunityId),
        reason === 'adjudicada' ? 'adjudicada' : 'vencida',
        CLOSED_BEFORE_AI_NOTE[reason]
      )
    }
    const closedEarly = screen.closed.length

    // 7b. Exclusions (base list, the company's own exclusions, products).
    for (const { tender, reason } of screen.excluded) {
      await saveRawPublication(
        run.id,
        tender,
        rawByOpportunityId.get(tender.opportunityId),
        'exclusion_rechazado',
        reason
      )
    }

    // 7b-bis. Triage (CRIBA2): the keyword-rejected calls — open, not excluded,
    // not already known — go, in batches, to a cheap model with the company
    // profile; the ones it scores high enough (up to TRIAGE_MAX_PROMOTED)
    // continue the normal flow — stage gate, full AI analysis, score threshold.
    // A failure only skips the triage.
    const triage = triageConfig()
    const triageEligible = triage.enabled ? screen.triageEligible : []
    const triageOutcome = await runTriage(
      company,
      triageEligible.map((tender) => ({ tender, data: matchData.get(tender.tenderId) })),
      triage
    )
    const triagePromoted = triageOutcome.promoted.map((p) => p.candidate.tender)
    for (const verdict of triageOutcome.promoted) {
      triageNotes.set(verdict.candidate.tender, triagePromotedReason(verdict))
    }
    const promotedIds = new Set(triagePromoted.map((t) => t.opportunityId))
    const triageRejections = new Map<string, TriageRejection>()
    for (const v of triageOutcome.rejected) {
      triageRejections.set(v.candidate.tender.opportunityId, { kind: 'scored', score: v.score, reason: v.reason })
    }
    for (const v of triageOutcome.overCap) {
      triageRejections.set(v.candidate.tender.opportunityId, { kind: 'over_cap', score: v.score, reason: v.reason, max: triage.maxPromoted })
    }
    for (const c of triageOutcome.unscored) triageRejections.set(c.tender.opportunityId, { kind: 'unscored' })
    for (const c of triageOutcome.unchecked) triageRejections.set(c.tender.opportunityId, { kind: 'failed' })
    if (triageEligible.length > 0) {
      console.log(
        `[CRIBAL][TRIAGE] empresa=${company.companyName} modelo=${triage.model} min_score=${triage.minScore} ${triageLogLine(triageOutcome, triageEligible.length)}`
      )
    }
    for (const { tender, reason } of screen.keywordRejected) {
      if (promotedIds.has(tender.opportunityId)) continue
      const rejection = triageRejections.get(tender.opportunityId)
      const finalReason = rejection ? triageRejectedReason(reason, rejection) : reason
      await saveRawPublication(
        run.id,
        tender,
        rawByOpportunityId.get(tender.opportunityId),
        'keyword_rechazado',
        finalReason
      )
    }
    const screened = [...screen.keywordPassed, ...triagePromoted]

    // 7c. Stage gate.
    const stageByOpportunityId = new Map<string, StageGateResult>()
    const stageGatePassed: NormalizedTender[] = []
    for (const tender of screened) {
      const stageResult = applyStageGate(tender)
      if (!stageResult.isOpenTender) {
        await saveRawPublication(
          run.id,
          tender,
          rawByOpportunityId.get(tender.opportunityId),
          'stage_gate_rechazado',
          stageResult.reason
        )
        continue
      }
      stageByOpportunityId.set(tender.opportunityId, stageResult)
      stageGatePassed.push(tender)
    }
    console.log(
      `[CRIBAL][STAGE-GATE] ${screened.length} → ${stageGatePassed.length} llamados abiertos`
    )

    // Calls dropped as already closed: right after the date filter (7a,
    // `cerrados`) plus the second barrier before the AI (7c-bis RSS text and
    // 7d-bis detail page, `cerrados_pre_ia`). Run.itemsExpired and the log's
    // skipped_closed_before_ai count both.
    let itemsExpired = closedEarly

    // 7c-bis. Drop tenders whose RSS closing date is already in the past. ARCE
    // re-surfaces a tender in the feed when it is modified (e.g. at close time), so
    // a just-closed tender re-enters the window and passes the phrase-based stage
    // gate; its detail page no longer shows the dates, so enrichment cannot catch
    // it. The RSS text still carries "Recepción de ofertas hasta: ...", so we read
    // it here (no network) and drop the closed ones, counting them as expired (not
    // as "ya_existentes"). Unknown closing date → kept (pass-through).
    const now = new Date()
    const openTenders: NormalizedTender[] = []
    for (const tender of stageGatePassed) {
      const closing = parseClosingFromText(`${tender.title} ${tender.description}`)
      if (closing && isClosingInPast(closing, now)) {
        itemsExpired++
        await saveRawPublication(
          run.id,
          tender,
          rawByOpportunityId.get(tender.opportunityId),
          'vencida',
          'Cierre de ofertas ya pasado (según el texto del RSS); no se envía a la IA'
        )
        continue
      }
      openTenders.push(tender)
    }
    if (itemsExpired > 0) {
      console.log(
        `[CRIBAL][STAGE-GATE] ${itemsExpired} llamado(s) ya cerrados descartados por fecha de cierre del RSS`
      )
    }

    // 7d. DB duplicate check (scoped to this company).
    const { newTenders, duplicates, onboardingMatches } = await filterDuplicates(
      openTenders,
      company.id
    )
    for (const tender of duplicates) {
      await saveRawPublication(
        run.id,
        tender,
        rawByOpportunityId.get(tender.opportunityId),
        'duplicado',
        'Ya existe una oportunidad con este opportunityId en la base de datos'
      )
    }

    // 7d-promote. A candidate that already exists as an onboarding-sample
    // opportunity: if it is still open and was marked relevant (by the user or
    // the AI during onboarding), promote it to source=pipeline — reusing the
    // stored classification and the user's mark, with no AI call — so it shows on
    // the dashboard and counts as relevant in the email. Not-relevant marks and
    // expired/awarded tenders stay as onboarding calibration.
    const promotedRelevant: Opportunity[] = []
    let itemsPromoted = 0
    // Reasons an onboarding candidate was NOT promoted, for visibility.
    const noPromo = {
      vencida: 0,
      adjudicada: 0,
      sin_fecha: 0,
      no_relevante_usuario: 0,
      no_relevante_ia: 0,
      otra: [] as string[],
    }
    // Onboarding opportunities have no AI category; give promoted ones a short
    // rubro derived from the company's capabilities so they are not shown as "—".
    // Stored whole: the UI truncates at a word boundary (CategoryBadge). It used
    // to be cut to 40 chars here, mid-word ("… distribución de elect").
    const companyRubro = company.capabilities.find((c) => c.trim())?.trim() ?? null
    // Full RSS text of the candidates from the shared store (one query): the
    // per-company copy is cut to 800 chars, which can drop "Recepción de
    // ofertas hasta" at the end of a long description.
    const onboardingRss = new Map(
      onboardingMatches.length > 0
        ? (
            await prisma.globalTender.findMany({
              where: { tenderId: { in: onboardingMatches.map((m) => m.tender.tenderId) } },
              select: { tenderId: true, title: true, rssContent: true },
            })
          ).map((g) => [g.tenderId, g])
        : []
    )
    for (const match of onboardingMatches) {
      // The stored status encodes the final mark (the user's wins over the AI):
      // NUEVA = relevant; otherwise not relevant → keep as calibration, and
      // record whether it was the user or the AI who marked it so.
      if (match.status !== 'NUEVA') {
        if (match.userMarked) noPromo.no_relevante_usuario++
        else noPromo.no_relevante_ia++
        continue
      }
      // Promote only a call confirmed open: closing date known and in the
      // future. Onboarding samples are old tenders whose detail page often no
      // longer shows dates, so "no date" is not "open" (it was promoted and
      // emailed as relevant with "sin fecha"). The RSS text of this candidate
      // and the full shared RSS copy (global_tenders, keyed by the bare ARCE id)
      // are the fallbacks.
      const { closingDate: detailClosing, isAdjudicated } = await fetchTenderClosing(match.tender.tenderId)
      const globalRss = onboardingRss.get(match.tender.tenderId)
      const rssClosing =
        parseClosingFromText(`${match.tender.title} ${match.tender.description}`) ??
        (globalRss ? parseClosingFromText(`${globalRss.title ?? ''} ${globalRss.rssContent ?? ''}`) : null)
      const decision = promotionDecision(
        { adjudicated: isAdjudicated, detailClosing, rssClosing, storedClosing: match.closingDate },
        new Date()
      )
      if (!decision.promote) {
        noPromo[decision.reason]++
        continue
      }
      const closingDate = decision.closingDate
      try {
        const promoted = await prisma.opportunity.update({
          where: { id: match.opportunityDbId },
          data: {
            source: 'pipeline',
            runId: run.id,
            closingDate,
            ...(match.tender.publicationDate ? { publicationDate: match.tender.publicationDate } : {}),
            ...(companyRubro ? { category: companyRubro } : {}),
          },
        })
        promotedRelevant.push(promoted)
        itemsPromoted++
        // Enrichment is awaited later (before the digest), together with the
        // newly saved opportunities.
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        errors.push({ stage: 'promote', message })
        noPromo.otra.push(match.tender.opportunityId)
        console.error(`[CRIBAL][PROMO] Error promoviendo ${match.tender.opportunityId}: ${message}`)
      }
    }
    if (itemsPromoted > 0) {
      console.log(
        `[CRIBAL][PROMO] ${itemsPromoted} oportunidad(es) del onboarding promovidas a pipeline — ${company.companyName}`
      )
    }
    if (onboardingMatches.length - itemsPromoted > 0) {
      const ids = noPromo.otra.length > 0 ? ` ids_otra=[${noPromo.otra.join(', ')}]` : ''
      console.log(
        `[CRIBAL][PROMO] empresa=${company.companyName} no_promovidas: vencida=${noPromo.vencida} adjudicada=${noPromo.adjudicada} sin_fecha=${noPromo.sin_fecha} no_relevante_usuario=${noPromo.no_relevante_usuario} no_relevante_ia=${noPromo.no_relevante_ia} otra=${noPromo.otra.length}${ids}`
      )
    }

    // 7d-bis. Every run: drop the new candidates whose call is already closed
    // (awarded, closing past, or undated and older than 21 days) before the AI —
    // the same rule the digest applies, so no tokens go to calls nobody can bid
    // on. They are audited but do NOT make the run PARTIAL. The first run then
    // classifies the open ones up to the cap (nearest closing first); anything
    // beyond is left "sin clasificar" and retried next run (never dropped).
    let tendersToClassify = newTenders
    const firstRunOverflow: NormalizedTender[] = []
    let skippedClosedBeforeAi = 0
    if (newTenders.length > 0) {
      const { open, closed } = await splitClosedBeforeAi(newTenders, new Date())
      skippedClosedBeforeAi = closed.length
      itemsExpired += closed.length
      for (const { tender, reason } of closed) {
        await saveRawPublication(
          run.id,
          tender,
          rawByOpportunityId.get(tender.opportunityId),
          reason === 'adjudicada' ? 'adjudicada' : 'vencida',
          CLOSED_BEFORE_AI_NOTE[reason]
        )
      }
      if (firstRun) {
        const { selected, overflow } = capFirstRun(open)
        tendersToClassify = selected
        for (const tender of overflow) {
          firstRunOverflow.push(tender)
          await saveRawPublication(
            run.id,
            tender,
            rawByOpportunityId.get(tender.opportunityId),
            'sin_clasificar',
            'Primera corrida: fuera del tope de clasificación; se reintenta en la próxima corrida'
          )
        }
      } else {
        tendersToClassify = open.map((o) => o.tender)
      }
      const byReason = (r: ClosedBeforeAiReason) => closed.filter((c) => c.reason === r).length
      console.log(
        `[CRIBAL][PIPELINE] empresa=${company.companyName} cerradas_por_ficha=${skippedClosedBeforeAi} (adjudicadas=${byReason('adjudicada')} vencidas=${byReason('vencida')} sin_fecha_antiguas=${byReason('sin_fecha_antigua')}) abiertas=${open.length}${firstRun ? ` fuera_del_tope=${firstRunOverflow.length}` : ''}`
      )
    }

    // 7e. Passed all filters — sent to AI.
    const rawPubIdByOpportunityId = new Map<string, string>()
    for (const tender of tendersToClassify) {
      const rawPubId = await saveRawPublication(
        run.id,
        tender,
        rawByOpportunityId.get(tender.opportunityId),
        'enviado_a_ia',
        null
      )
      if (rawPubId) rawPubIdByOpportunityId.set(tender.opportunityId, rawPubId)
    }

    // 8. Update stage counters.
    await prisma.run.update({
      where: { id: run.id },
      data: {
        itemsAfterKeyword: screened.length,
        itemsAfterStageGate: stageGatePassed.length,
        itemsSentToAi: tendersToClassify.length,
      },
    })

    // 9. Classify with Claude. A fatal AI failure (no credit / throttled / down)
    // must fail the run and NOT advance lastSuccessfulRunAt, like feeds down.
    // The company's onboarding marks calibrate the classifier.
    const onboardingExamples = await getOnboardingExamples(company.id)
    let classification: ClassificationOutcome
    try {
      classification = await classifyTenders(
        tendersToClassify,
        company,
        onboardingExamples,
        genericItems
      )
    } catch (error) {
      if (error instanceof AiServiceError) {
        const kind = aiFailureKind(error)
        const reason = `Falló: ${aiErrorReason(error.type)}`
        errors.push({ stage: 'ai', message: `${error.type}: ${error.message}` })
        console.error(`[CRIBAL] Clasificación IA falló para ${company.companyName}: ${error.type}`)
        await prisma.run.update({
          where: { id: run.id },
          data: {
            status: 'FAILED',
            finishedAt: new Date(),
            failureReason: aiErrorReason(error.type),
            failureDetail: error.message.slice(0, 500),
            errors: errors as unknown as Prisma.InputJsonValue,
          },
        })
        return {
          status: 'FAILED',
          feedsTotal: company.rssFeeds.length,
          feedsFailed,
          allFeedsFailed: false,
          failureKind: kind,
          errorSummary: reason,
        }
      }
      throw error
    }
    const { results: classifications, unclassifiedIds } = classification
    if (unclassifiedIds.length > 0) {
      console.warn(
        `[CRIBAL][IA] ${unclassifiedIds.length} llamado(s) sin clasificar para ${company.companyName}`
      )
      // Record them for audit; they are NOT saved as opportunities and the run is
      // marked PARTIAL below, so they are retried on the next run.
      for (const opportunityId of unclassifiedIds) {
        const rawPubId = rawPubIdByOpportunityId.get(opportunityId)
        if (rawPubId) {
          await prisma.rawPublication.update({
            where: { id: rawPubId },
            data: {
              filterResult: 'sin_clasificar',
              filterReason: 'La IA no pudo clasificarla (respuesta incompleta); se reintenta',
            },
          })
        }
      }
    }
    const tenderByOpportunityId = new Map(tendersToClassify.map((t) => [t.opportunityId, t]))

    // 10. Persist relevant opportunities; annotate the rest.
    const savedOpportunities: Opportunity[] = []
    for (const result of classifications) {
      const tender = tenderByOpportunityId.get(result.opportunityId)
      if (!tender) continue

      const rawPubId = rawPubIdByOpportunityId.get(result.opportunityId)
      // Relevance is derived from the score (and the minimum the company set),
      // never from the category label.
      const isRelevant = result.score >= company.minimumScore

      if (isRelevant) {
        try {
          const stageResult = stageByOpportunityId.get(result.opportunityId)
          const opportunity = await prisma.opportunity.create({
            data: {
              companyId: company.id,
              runId: run.id,
              opportunityId: tender.opportunityId,
              externalId: tender.tenderId,
              sourceType: tender.source,
              publicationDate: tender.publicationDate,
              organismo: tender.organismo || null,
              title: tender.title,
              description: tender.description || null,
              url: tender.url,
              tenderType: tender.tenderType,
              category: result.category,
              score: result.score,
              summary: result.summary,
              recommendedPlay: result.recommendedPlay,
              stageGatePassed: true,
              stageGateReason: stageResult?.reason ?? null,
              aiRawOutput: result as unknown as Prisma.InputJsonValue,
            },
          })
          savedOpportunities.push(opportunity)
          // Enrichment is awaited later (before the digest) so the email reflects
          // the real closing date / adjudication status, not the just-saved state.

          if (rawPubId) {
            await prisma.rawPublication.update({
              where: { id: rawPubId },
              data: {
                filterResult: 'guardado',
                filterReason: withTriageNote(tender, `Relevante (score ${result.score}): ${result.summary}`),
              },
            })
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          errors.push({ stage: 'save_opportunity', message })
          console.error(
            `[CRIBAL] Error guardando oportunidad ${tender.opportunityId}: ${message}`
          )
        }
      } else if (rawPubId) {
        await prisma.rawPublication.update({
          where: { id: rawPubId },
          data: {
            filterReason: withTriageNote(tender, `Descartado por IA (score ${result.score} < ${company.minimumScore}): ${result.summary}`),
          },
        })
      }
    }

    // 11. Update opportunities counters. Relevant opportunities shown to the
    // user are the ones saved from classification plus the promoted onboarding
    // matches.
    const relevantOpportunities = [...savedOpportunities, ...promotedRelevant]
    await prisma.run.update({
      where: { id: run.id },
      data: { opportunitiesSaved: savedOpportunities.length, itemsPromoted, itemsExpired },
    })

    // Funnel: one line per company/run so the whole pipeline is visible at a
    // glance (raw → date → keyword/exclusion → stage gate → dedup → promote → AI).
    console.log(
      pipelineFunnelLine({
        company: company.companyName,
        raw: items.length,
        afterDate: afterDate.length,
        closed: closedEarly,
        excluded: screen.excluded.length,
        keyword: screen.keywordPassed.length,
        triage: triagePromoted.length,
        stageGate: stageGatePassed.length,
        existing: duplicates.length + onboardingMatches.length,
        closedPreAi: itemsExpired - closedEarly,
        promoted: itemsPromoted,
        newTenders: newTenders.length,
        toAi: tendersToClassify.length,
        saved: savedOpportunities.length,
      })
    )

    // 11b. Ingest failed tenders (desiertas / ofertas rechazadas) and recompute
    // niches. Best-effort — a failure here must never break the main pipeline.
    let newDigestNiches: NicheDigestItem[] = []
    try {
      const { ingested, nichesUpdated } = await ingestFailedTenders(company, run.id)
      await prisma.run.update({
        where: { id: run.id },
        data: { failedTendersFound: ingested, nichesDetected: nichesUpdated },
      })
      // High-signal niches touched during this run feed the digest section.
      newDigestNiches = await prisma.niche.findMany({
        where: {
          companyId: company.id,
          signalStrength: { in: ['ALTA', 'MEDIA'] },
          status: { notIn: ['DESCARTADO', 'ARCHIVADO'] },
          updatedAt: { gte: run.startedAt },
        },
        orderBy: [{ signalStrength: 'asc' }, { lastFailureAt: 'desc' }],
        select: {
          id: true,
          label: true,
          category: true,
          failureCount: true,
          lastFailureAt: true,
        },
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      errors.push({ stage: 'failed_tenders', message })
      console.error(`[CRIBAL][NICHOS] Error ingiriendo fallos: ${message}`)
    }

    // 11c. Re-enrich opportunities the user is working (PROCESANDO /
    // PENDIENTE_RESPUESTA) so their dates and pliego data stay fresh. Best-effort.
    // (`url` is always present, so no null check is needed.)
    try {
      const watchedOpportunities = await prisma.opportunity.findMany({
        where: {
          companyId: company.id,
          status: { in: [OpportunityStatus.PROCESANDO, OpportunityStatus.PENDIENTE_RESPUESTA] },
        },
        select: { id: true },
      })

      for (const opp of watchedOpportunities) {
        await enrichOpportunity(companyScope, opp.id)
        await new Promise((resolve) => setTimeout(resolve, 500))
      }

      if (watchedOpportunities.length > 0) {
        console.log(
          `[CRIBAL] Re-enriquecidas ${watchedOpportunities.length} oportunidades en seguimiento`
        )
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      errors.push({ stage: 'reenrich', message })
      console.error(
        `[CRIBAL] Error re-enriqueciendo oportunidades en seguimiento: ${message}`
      )
    }

    // 11d. Enrich the relevant opportunities (saved + promoted) and re-read them
    // from the DB BEFORE building the digest, so the email reflects the real
    // closing date and adjudication status. An opportunity the enrichment just
    // marked DESCARTADA (e.g. an awarded Compra Directa) or whose closing date is
    // already past must not count or show as relevant.
    const relevantIds = relevantOpportunities.map((o) => o.id)
    for (const id of relevantIds) {
      try {
        await enrichOpportunity(companyScope, id)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        console.error(`[CRIBAL][ENRICH] Error enriqueciendo relevante ${id}: ${message}`)
      }
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
    const freshRelevant =
      relevantIds.length > 0
        ? await prisma.opportunity.findMany({ where: { id: { in: relevantIds } } })
        : []
    const digestNow = new Date()
    // 11e. Still no closing date after enrichment and the RSS fallback, and no
    // open signal: an old publication (> 21 days) is almost certainly closed
    // (ARCE drops the dates once a call closes) → CERRADA, out of the email. A
    // recent one is kept and shown as "Sin fecha de cierre informada".
    for (const opp of freshRelevant) {
      if (unknownClosingDecision(opp, digestNow) !== 'close') continue
      try {
        await prisma.opportunity.update({
          where: scopedWhere(companyScope, { id: opp.id }),
          data: { status: OpportunityStatus.CERRADA },
        })
        opp.status = OpportunityStatus.CERRADA
        console.log(
          `[CRIBAL][PIPELINE] ${opp.title} — sin fecha y antigua (publicada ${opp.publicationDate?.toISOString().slice(0, 10)}) — marcada como cerrada`
        )
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        console.error(`[CRIBAL][PIPELINE] Error cerrando ${opp.id} (sin fecha y antigua): ${message}`)
      }
    }
    const relevantForEmail = freshRelevant.filter((o) => isOpportunityStillOpen(o, digestNow))
    // MAIL1.3: "Guardadas" counts only the saved opportunities still open after
    // the enrichment (an awarded or expired one is not a result of the run).
    const savedIds = new Set(savedOpportunities.map((o) => o.id))
    const savedStillOpen = relevantForEmail.filter((o) => savedIds.has(o.id)).length
    if (savedStillOpen !== savedOpportunities.length) {
      await prisma.run.update({ where: { id: run.id }, data: { opportunitiesSaved: savedStillOpen } })
      console.log(
        `[CRIBAL][PIPELINE] empresa=${company.companyName} guardadas_abiertas=${savedStillOpen} (de ${savedOpportunities.length} guardadas; el resto se cerró al enriquecer)`
      )
    }
    console.log(
      `[CRIBAL][PIPELINE] empresa=${company.companyName} relevantes=${relevantForEmail.length} (de ${relevantOpportunities.length} guardadas/promovidas, tras enriquecimiento)`
    )

    // 12. Send the digest email — but not for a partial run unless it produced
    // new relevant opportunities (a partial run must never look like "no news").
    const suppressEmail = someFeedsFailed && relevantForEmail.length === 0
    if (suppressEmail) {
      console.log(
        `[CRIBAL][EMAIL] Corrida parcial sin relevantes — no se envía email (${company.companyName}, run ${run.id})`
      )
    } else {
      try {
        await sendDigest(relevantForEmail, company, run.id, newDigestNiches)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        errors.push({ stage: 'email', message })
        console.error(`[CRIBAL][EMAIL] Error enviando email: ${message}`)
      }
    }

    // 13. Mark the run completed/partial. Only a fully successful run (every feed
    // OK and every tender classified) advances lastSuccessfulRunAt, so a partial
    // run retries next cron and the search window keeps covering the gap. Tenders
    // the AI could not classify also make the run PARTIAL so they are retried.
    // Tenders left unclassified by a truncated AI response, plus first-run
    // tenders beyond the classification cap, both keep the run PARTIAL so they
    // are retried next run.
    const unclassifiedTotal = unclassifiedIds.length + firstRunOverflow.length
    const hasUnclassified = unclassifiedTotal > 0
    const finalStatus = someFeedsFailed || hasUnclassified ? 'PARTIAL' : 'COMPLETED'
    const partialReasons: string[] = []
    if (someFeedsFailed) partialReasons.push('algunos feeds de ARCE no respondieron')
    if (hasUnclassified) {
      partialReasons.push(`${unclassifiedTotal} licitación(es) quedaron sin clasificar`)
    }
    await prisma.run.update({
      where: { id: run.id },
      data: {
        status: finalStatus,
        finishedAt: new Date(),
        failureReason: finalStatus === 'PARTIAL' ? partialReasons.join('; ') : null,
        errors: errors as unknown as Prisma.InputJsonValue,
      },
    })
    if (finalStatus === 'COMPLETED') {
      await prisma.companyConfig.update({
        where: { id: companyId },
        data: { lastSuccessfulRunAt: new Date() },
      })
    }

    // The company has now run through the pipeline (COMPLETED or PARTIAL), so it
    // is no longer just "registered, awaiting first run": move PENDING → ACTIVE.
    if (company.registrationStatus === 'PENDING') {
      await prisma.companyConfig.update({
        where: { id: companyId },
        data: { registrationStatus: 'ACTIVE' },
      })
    }

    // Pliego conditions for the new calls, in the background (shared across
    // companies; a failure here never touches the run or the e-mail).
    await enqueueConditionsForNewOpportunities(savedOpportunities)

    console.log(
      `[CRIBAL] Pipeline ${finalStatus === 'PARTIAL' ? 'parcial' : 'completado'} — ${company.companyName}: ${savedOpportunities.length} oportunidades guardadas`
    )
    return {
      status: finalStatus,
      feedsTotal,
      feedsFailed,
      allFeedsFailed: false,
      errorSummary: someFeedsFailed ? summarizeFeedFailures(fetchErrors).slice(0, 500) : undefined,
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    errors.push({ stage: 'pipeline', message })
    console.error(`[CRIBAL] Pipeline FALLIDO para ${company.companyName}: ${message}`)
    await prisma.run.update({
      where: { id: run.id },
      data: {
        status: 'FAILED',
        finishedAt: new Date(),
        failureReason: 'error inesperado',
        failureDetail: message.slice(0, 500),
        errors: errors as unknown as Prisma.InputJsonValue,
      },
    })
    return {
      status: 'FAILED',
      feedsTotal: company.rssFeeds.length,
      feedsFailed: 0,
      allFeedsFailed: false,
      failureKind: 'other',
      errorSummary: message.slice(0, 500),
    }
  }
}

/**
 * Run the pipeline for every active company that is due to run according to its
 * cadence (`lookbackDays`). The daily cron fires this; each company decides
 * internally whether it is due. Companies not yet due are skipped. Per-company
 * manual runs bypass this by calling `runPipeline` directly.
 *
 * `triggeredBy` only affects logging: 'cron' marks scheduled runs so they can be
 * told apart from manual runs in the logs.
 */
export async function runPipelineAllCompanies(
  triggeredBy: 'cron' | 'manual' = 'manual'
): Promise<void> {
  return runUnscoped('pipeline: scheduled criba across all companies (system code)', () =>
    runAllCompanies(triggeredBy)
  )
}

async function runAllCompanies(triggeredBy: 'cron' | 'manual'): Promise<void> {
  const prefix = triggeredBy === 'cron' ? '[CRIBAL][CRON]' : '[CRIBAL]'
  const trigger: RunTrigger = triggeredBy === 'cron' ? 'SCHEDULED' : 'MANUAL'
  const companies = await prisma.companyConfig.findMany({
    where: { isActive: true },
    include: {
      _count: { select: { users: true, accesses: true } },
      organization: {
        select: {
          _count: { select: { memberships: true } },
          subscription: { select: { status: true, trialEndsAt: true } },
        },
      },
    },
  })

  console.log(`${prefix} Iniciando pipeline para ${companies.length} empresas activas...`)
  const ip = await egressIp()
  console.log(`${prefix} IP de salida: ${ip ?? 'desconocida'}`)

  const now = new Date()
  let skipped = 0
  const results: PipelineRunResult[] = []

  // Decide which companies run this pass, so the shared ingestion only warms the
  // feeds they actually need.
  const dueCompanies = companies.filter((company) => {
    // Skip only when nobody can see the results by any path: no direct user
    // (User.companyId), no membership in its organization, no VIEWER access.
    const reachable = hasAccessHolders({
      directUsers: company._count.users,
      orgMemberships: company.organization?._count.memberships ?? 0,
      companyAccesses: company._count.accesses,
    })
    if (!reachable) {
      console.log(`[CRIBAL] Omitiendo ${company.companyName} — sin usuarios asociados`)
      skipped++
      return false
    }
    // Read-only plan (trial over, not activated): no criba, so no digest or
    // urgency emails either.
    if (getAccessLevel(company.organization?.subscription ?? null, now) === 'READ_ONLY') {
      console.log(`[CRIBAL][SUBS] Omitiendo ${company.companyName} — plan en solo lectura`)
      skipped++
      return false
    }
    if (!isDueToRun(company.lastSuccessfulRunAt, company.lookbackDays, now)) {
      const days = daysUntilNextRun(company.lastSuccessfulRunAt, company.lookbackDays, now)
      console.log(`[CRIBAL] Omitiendo ${company.companyName} — próxima ejecución en ${days} día(s)`)
      skipped++
      return false
    }
    return true
  })

  // Shared ingestion pass: download every feed the due companies need (plus the
  // global failure feeds) once, into the cache, before any company runs. On a
  // total ARCE outage this reports FAILED but we still proceed — each company
  // then processes whatever is already saved.
  if (dueCompanies.length > 0) {
    const feedUrls = [...dueCompanies.flatMap((c) => c.rssFeeds), ...FAILURE_FEED_URLS]
    try {
      // Items for every tender inside the widest date window of the due companies.
      const windows = await Promise.all(dueCompanies.map((c) => companyWindowDays(c, now)))
      const ingestion = await runGlobalIngestion(feedUrls, now, {
        enrich: { feeds: dueCompanies.flatMap((c) => c.rssFeeds), windowDays: Math.max(...windows.map((w) => w.windowDays)) },
      })
      console.log(
        `${prefix} Ingesta global: ${ingestion.status} — ${ingestion.feedsTotal} feeds, ${ingestion.feedsFromCache} sin re-descargar`
      )
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error(`${prefix} Error en ingesta global (se continúa): ${message}`)
    }
  }

  let ran = 0
  for (const company of dueCompanies) {
    try {
      // The global ingestion already ran once above for every due company's
      // feeds, so each company run skips its own ingestion and reads the cache.
      results.push(await runPipeline(company.id, { skipGlobalIngestion: true, trigger, egressIp: ip }))
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error(`${prefix} Error inesperado en ${company.companyName}: ${message}`)
    }
    ran++
  }

  // A company whose feeds could not be read (its run FAILED, no digest sent):
  // one admin alert per day, with the outbound IP.
  const feedsDownCount = results.filter((r) => r.allFeedsFailed).length
  if (feedsDownCount > 0) {
    const errorSummary = results.find((r) => r.errorSummary)?.errorSummary
    try {
      await sendAdminFeedsDownAlert(feedsDownCount, errorSummary)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error(`${prefix} Error enviando aviso al administrador: ${message}`)
    }
  }

  // Any AI billing failure (no credit) → one admin alert per day.
  const billing = results.filter((r) => r.failureKind === 'ai_billing')
  if (billing.length > 0) {
    try {
      await sendAdminAiBillingAlert(billing.length, billing.find((r) => r.errorSummary)?.errorSummary)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error(`${prefix} Error enviando aviso de IA al administrador: ${message}`)
    }
  }

  console.log(
    `${prefix} Pipeline completado — ${ran} empresa(s) ejecutadas, ${skipped} omitidas`
  )
}
