// CRIBA2.1 Part 6: the closing table of criba:replay — per company, what each
// layer lets through over the replayed days and what the triage would cost,
// plus the full analysis of what it promotes. Pure.

export interface ScoredPick {
  tenderId: string
  /** Pipeline run the tender was last seen in (the per-run cap applies to it). */
  runId: string
  score: number
}

/**
 * The pipeline promotes at most `max` per run and company, best score first:
 * replay that cap per run over everything that scored high enough. Returns the
 * promoted tender ids. Stable on equal scores.
 */
export function capPerRun(picks: readonly ScoredPick[], max: number): Set<string> {
  const byRun = new Map<string, ScoredPick[]>()
  for (const pick of picks) byRun.set(pick.runId, [...(byRun.get(pick.runId) ?? []), pick])
  const promoted = new Set<string>()
  for (const runPicks of byRun.values()) {
    for (const pick of [...runPicks].sort((a, b) => b.score - a.score).slice(0, max)) promoted.add(pick.tenderId)
  }
  return promoted
}

/** The parts of the cost of fully analysing one promoted call. */
export interface AnalysisCostBasis {
  /** Full classification (Sonnet), estimated from the prompt size: its tokens are not stored. */
  classifyUsd: number
  /** Average real cost of one pliego analysis (tender_conditions tokens) of the last days; null when none. */
  conditionsAvgUsd: number | null
  /** Share of the calls sent to the full AI that were saved as relevant (real, last days). */
  relevantShare: number
}

/** USD per promoted call: classification + the pliego analysis of the ones that turn out relevant. */
export function analysisCostPerCall(basis: AnalysisCostBasis): number {
  return basis.classifyUsd + basis.relevantShare * (basis.conditionsAvgUsd ?? 0)
}

export interface SummaryRow {
  company: string
  oldPassed: number
  newPassed: number
  /** Promoted by the triage, with the per-run cap; null when the triage was not replayed. */
  triagePromoted: number | null
  /** Days with a run of this company in the window. */
  runDays: number
  triageCostUsd: number | null
  /** Estimated cost of the full analysis of what the triage promoted; null without triage. */
  analysisCostUsd: number | null
}

const usd = (n: number | null): string => (n === null ? '—' : n.toFixed(4))

function pad(cells: string[], widths: number[]): string {
  return cells.map((cell, i) => (i === 0 ? cell.padEnd(widths[i]) : cell.padStart(widths[i]))).join(' │ ')
}

/** The aligned text table with a totals row. */
export function summaryTable(rows: readonly SummaryRow[]): string {
  const header = ['Empresa', 'Filtro viejo', 'Keywords nuevas', '+Triage', 'Promovidos/día', 'Costo triage USD', 'Costo análisis USD']
  const line = (r: SummaryRow): string[] => [
    r.company,
    String(r.oldPassed),
    String(r.newPassed),
    r.triagePromoted === null ? '—' : `+${r.triagePromoted}`,
    r.triagePromoted === null ? '—' : (r.triagePromoted / Math.max(1, r.runDays)).toFixed(1),
    usd(r.triageCostUsd),
    usd(r.analysisCostUsd),
  ]
  const withTriage = rows.some((r) => r.triagePromoted !== null)
  const sum = (pick: (r: SummaryRow) => number | null): number => rows.reduce((acc, r) => acc + (pick(r) ?? 0), 0)
  const totalDays = Math.max(1, ...rows.map((r) => r.runDays))
  const totals = [
    'TOTAL',
    String(sum((r) => r.oldPassed)),
    String(sum((r) => r.newPassed)),
    withTriage ? `+${sum((r) => r.triagePromoted)}` : '—',
    withTriage ? (sum((r) => r.triagePromoted) / totalDays).toFixed(1) : '—',
    withTriage ? usd(sum((r) => r.triageCostUsd)) : '—',
    withTriage ? usd(sum((r) => r.analysisCostUsd)) : '—',
  ]
  const body = [header, ...rows.map(line), totals]
  const widths = header.map((_, i) => Math.max(...body.map((cells) => cells[i].length)))
  const rule = widths.map((w) => '─'.repeat(w)).join('─┼─')
  return [pad(header, widths), rule, ...rows.map((r) => pad(line(r), widths)), rule, pad(totals, widths)].join('\n')
}
