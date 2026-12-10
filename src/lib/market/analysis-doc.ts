import type { TenderItem } from '@/lib/scraper/arce-parser'
import type { CodeCoverage } from './lead-quota'
import { groupAwardLines, referenceStats, withoutOutliers, type ExclusionReason, type MarketLine, type ReferenceStats } from './award-matching'

// The per-item market analysis (MKT1), stored as a versioned JSON document in
// MarketAnalysis.adjudications — no schema change. Version 1 (before MKT1) was
// a plain array of AdjudicationRecord and is still rendered as before.
//
// The same document carries the background job's state, so the Mercado tab can
// show "Analizando mercado… (N de M adjudicaciones)" and refresh when done.

/**
 * Version 3 adds the per-code coverage (`codes`), the articles counter of the
 * progress and the per-article jobs ("Analizar este artículo"); version 2
 * documents are read as they are (those fields absent).
 */
export const MARKET_DOC_VERSION = 3
const READABLE_VERSIONS: ReadonlySet<number> = new Set([2, 3])

/** A running job whose heartbeat is older than this was interrupted (deploy, crash). */
export const STALE_JOB_MS = 5 * 60 * 1000

export interface ItemMarket {
  item: TenderItem
  exact: MarketLine[]
  sameArticle: MarketLine[]
  excluded: { line: MarketLine; reason: ExclusionReason }[]
  /**
   * Main reference over the exact matches WITHOUT their outliers (largest unit
   * + currency bucket). Recomputed on read (refineItemMarket), so analyses
   * stored before the outlier rule benefit too.
   */
  reference: ReferenceStats | null
  /** Indexes into `exact` of the atypical prices (absent in older documents). */
  outliers?: number[]
  /** Reference over "mismo artículo, otras características". */
  sameArticleReference: ReferenceStats | null
}

export interface MarketDocV2 {
  version: 2 | 3
  status: 'running' | 'done' | 'error'
  progress: {
    done: number
    total: number
    /** Articles whose picked awards were all read / articles of the call (v3). */
    codesDone?: number
    codesTotal?: number
  }
  startedAt: string
  /** Updated at every step of a running job. */
  heartbeatAt: string
  finishedAt: string | null
  /** Spanish message shown with "Reintentar". */
  error: string | null
  items: ItemMarket[]
  /** This very tender's award lines, when it is already adjudicated. */
  ownResult: MarketLine[] | null
  awardsAnalysed: number
  /**
   * Per article code (v3): awards in ARCE's feed and how many were analysed —
   * so an item without prices can say whether ARCE has none or they did not
   * fit in this analysis.
   */
  codes?: Record<string, CodeCoverage>
  /** Distinct awards in the feeds of all the codes (own tender excluded) (v3). */
  awardsAvailable?: number
  /** "Analizar este artículo" runs, per article code (v3). */
  articleJobs?: Record<string, ArticleJob>
}

export interface ArticleJob {
  status: 'running' | 'error'
  startedAt: string
  heartbeatAt: string
  error: string | null
}

export function runningDoc(now: Date): MarketDocV2 {
  const iso = now.toISOString()
  return {
    version: MARKET_DOC_VERSION,
    status: 'running',
    progress: { done: 0, total: 0 },
    startedAt: iso,
    heartbeatAt: iso,
    finishedAt: null,
    error: null,
    items: [],
    ownResult: null,
    awardsAnalysed: 0,
  }
}

/** The v2 document stored in `adjudications`, or null for the old (v1) shape. */
export function readMarketDoc(value: unknown): MarketDocV2 | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const doc = value as Partial<MarketDocV2>
  return typeof doc.version === 'number' && READABLE_VERSIONS.has(doc.version) ? (value as MarketDocV2) : null
}

export type MarketJobState = 'running' | 'done' | 'error' | 'interrupted'

/** An "Analizar este artículo" run: running, or 'error' (also when its heartbeat went stale). */
export function articleJobState(job: ArticleJob | undefined, now: Date): 'running' | 'error' | null {
  if (!job) return null
  if (job.status === 'error') return 'error'
  return now.getTime() - new Date(job.heartbeatAt).getTime() > STALE_JOB_MS ? 'error' : 'running'
}

/** The state to show: a running job without heartbeat for 5 minutes was interrupted. */
export function jobState(doc: MarketDocV2, now: Date): MarketJobState {
  if (doc.status !== 'running') return doc.status
  return now.getTime() - new Date(doc.heartbeatAt).getTime() > STALE_JOB_MS ? 'interrupted' : 'running'
}

/**
 * An item block as shown and summarised: the award lines regrouped against the
 * item's CONDITIONS (groupAwardLines: "Mayor o igual a 1200 W" is met by 1.500
 * W; exact values keep matching as before), outliers of the exact matches
 * flagged and the references recomputed without them. Applied when READING, so
 * stored analyses get the same treatment without re-analysing; the document
 * version does not change.
 */
export function refineItemMarket(market: ItemMarket): ItemMarket {
  if (!market.item.articleCode) {
    const { kept, outliers } = withoutOutliers(market.exact)
    return { ...market, outliers, reference: referenceStats(kept)[0] ?? null }
  }
  const regrouped = groupAwardLines(market.item, [...market.exact, ...market.sameArticle])
  const { kept, outliers } = withoutOutliers(regrouped.exact)
  return {
    ...market,
    exact: regrouped.exact,
    sameArticle: regrouped.sameArticle,
    excluded: [...market.excluded, ...regrouped.excluded],
    outliers,
    reference: referenceStats(kept)[0] ?? null,
    sameArticleReference: referenceStats(regrouped.sameArticle)[0] ?? null,
  }
}
