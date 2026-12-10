import type { MarketJobState } from './analysis-doc'

// What the Mercado tab shows, as a pure function of the server data and the
// optimistic client flag, so "Volver a analizar" never flickers:
//
//  click            → pending: the data on screen stay, dimmed, with the
//                     "Reanalizando…" notice and the button disabled;
//  server catches up → the latest row is the new RUNNING analysis: the page
//                     also passes the previous finished one, still dimmed;
//  job done          → the new data replace the old ones, not dimmed;
//  job failed        → the previous data come back (not dimmed) with the error.
//
// The client clears `pending` once the latest analysis id is the one the action
// returned (or the action failed), never in between.

export interface AnalysisSnapshot {
  id: string
  state: MarketJobState
}

export type PanelMode =
  | { kind: 'empty' }
  /** First analysis in progress: nothing to show yet. */
  | { kind: 'progress' }
  /** No usable results: the latest analysis failed or was interrupted. */
  | { kind: 'failed'; state: 'error' | 'interrupted' }
  | {
      kind: 'results'
      /** Which analysis is on screen. */
      source: 'current' | 'previous'
      /** A (re)analysis is running: dim the data, show the notice, disable the button. */
      refreshing: boolean
      /** The latest analysis failed; the previous results are shown with this error. */
      failure: 'error' | 'interrupted' | null
    }

export function marketPanelMode(
  current: AnalysisSnapshot | null,
  hasPrevious: boolean,
  pending: boolean
): PanelMode {
  if (pending) {
    if (current?.state === 'done') return { kind: 'results', source: 'current', refreshing: true, failure: null }
    if (hasPrevious) return { kind: 'results', source: 'previous', refreshing: true, failure: null }
    return { kind: 'progress' }
  }
  if (!current) return { kind: 'empty' }
  switch (current.state) {
    case 'done':
      return { kind: 'results', source: 'current', refreshing: false, failure: null }
    case 'running':
      return hasPrevious ? { kind: 'results', source: 'previous', refreshing: true, failure: null } : { kind: 'progress' }
    case 'error':
    case 'interrupted':
      return hasPrevious
        ? { kind: 'results', source: 'previous', refreshing: false, failure: current.state }
        : { kind: 'failed', state: current.state }
  }
}

/** Whether the optimistic flag can be cleared: the server shows the new analysis. */
export function pendingSettled(startedId: string | null, current: AnalysisSnapshot | null): boolean {
  return startedId !== null && current?.id === startedId
}

/**
 * "Analizando adjudicaciones: 57 de 120 · 18 de 31 artículos" ('' before the
 * awards are known; the articles part only for v3 documents).
 */
export function marketProgressText(progress: {
  done: number
  total: number
  codesDone?: number
  codesTotal?: number
}): string {
  if (progress.total <= 0) return ''
  const articles =
    progress.codesTotal !== undefined && progress.codesTotal > 0
      ? ` · ${progress.codesDone ?? 0} de ${progress.codesTotal} ${progress.codesTotal === 1 ? 'artículo' : 'artículos'}`
      : ''
  return `Analizando adjudicaciones: ${progress.done} de ${progress.total}${articles}`
}
