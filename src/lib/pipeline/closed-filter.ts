import type { NormalizedTender } from './normalizer'
import { parseClosingFromText } from './generic-text'
import { adjudicationState, parseTenderDetail } from '../scraper/arce-parser'
import { closedBeforeAiReason, type ClosedBeforeAiReason } from '../opportunities/closing-evidence'

// CRIBA2.3: the closed-call check runs right after the date filter, BEFORE the
// exclusions, keywords and triage, so an old call that re-enters the feed
// because it was modified or awarded never reaches the triage. It uses only
// what the shared ingestion left on global_tenders (award status and the
// cached detail page) — no network. Same rule as the check before the AI
// (closedBeforeAiReason): awarded / void, closing past, or undated and
// published more than 21 days ago. Without a usable detail page a call is
// never dropped for lack of data: it goes on and the pre-AI check (second
// barrier) looks again.

/** What global_tenders holds about a call's closing. */
export interface GlobalClosingData {
  /** MKT3a follow-up: ADJUDICADA_TOTAL | DESIERTA | SIN_EFECTO | … */
  awardStatus: string | null
  detailHtml: string | null
  htmlFetchedAt: Date | null
}

/** A cached detail page older than this says nothing about the closing date (it may have been extended). */
export const CLOSING_HTML_MAX_AGE_MS = 24 * 60 * 60 * 1000

/** The digested evidence (what the pipeline keeps instead of the HTML). */
export interface ClosingFacts {
  adjudicated: boolean
  /** Closing date from a fresh detail page; null when unknown. */
  detailClosing: Date | null
  /** A fresh detail page was read (enables the "undated and old" rule). */
  freshDetail: boolean
}

/** Digest global_tenders data into closing facts. Pure. */
export function closingFacts(data: GlobalClosingData, now: Date): ClosingFacts {
  const fresh =
    data.detailHtml !== null &&
    data.htmlFetchedAt !== null &&
    now.getTime() - data.htmlFetchedAt.getTime() < CLOSING_HTML_MAX_AGE_MS
  // An award is final: any copy of the page (or the follow-up status) shows it.
  const adjudicated = Boolean(data.awardStatus) || (data.detailHtml !== null && adjudicationState(data.detailHtml) !== null)
  const detailClosing = fresh && data.detailHtml !== null && !adjudicated ? parseTenderDetail(data.detailHtml).closingDate : null
  return { adjudicated, detailClosing, freshDetail: fresh }
}

/**
 * Why this call is already closed, or null to keep it. The closing comes from
 * the fresh detail page, else from the RSS text ("Recepción de ofertas
 * hasta …"). Pure.
 */
export function closedReason(tender: NormalizedTender, facts: ClosingFacts | undefined, now: Date): ClosedBeforeAiReason | null {
  const closing = facts?.detailClosing ?? parseClosingFromText(`${tender.title} ${tender.description}`)
  return closedBeforeAiReason(
    {
      adjudicated: facts?.adjudicated ?? false,
      detailFetched: facts?.freshDetail ?? false,
      closing,
      publicationDate: tender.publicationDate,
    },
    now
  )
}

export interface ClosedSplit {
  open: NormalizedTender[]
  closed: { tender: NormalizedTender; reason: ClosedBeforeAiReason }[]
}

/** Split the date-filtered calls into open and already closed. Pure. */
export function splitClosed(tenders: readonly NormalizedTender[], factsById: ReadonlyMap<string, ClosingFacts>, now: Date): ClosedSplit {
  const split: ClosedSplit = { open: [], closed: [] }
  for (const tender of tenders) {
    const reason = closedReason(tender, factsById.get(tender.tenderId), now)
    if (reason) split.closed.push({ tender, reason })
    else split.open.push(tender)
  }
  return split
}
