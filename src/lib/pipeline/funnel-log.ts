// The per-company funnel line, in the screening order (CRIBA2.3):
// fecha → cerrados → exclusiones → keyword → triage → etapa → … → a_ia. Pure.

export interface FunnelCounts {
  company: string
  raw: number
  afterDate: number
  /** Dropped as closed right after the date filter. */
  closed: number
  excluded: number
  keyword: number
  triage: number
  stageGate: number
  existing: number
  /** Dropped as closed by the second barrier before the AI. */
  closedPreAi: number
  promoted: number
  newTenders: number
  toAi: number
  saved: number
}

export function pipelineFunnelLine(c: FunnelCounts): string {
  return (
    `[CRIBAL][PIPELINE] empresa=${c.company} crudos=${c.raw} fecha=${c.afterDate} cerrados=${c.closed} ` +
    `exclusiones=${c.excluded} keyword=${c.keyword} triage=+${c.triage} etapa=${c.stageGate} ` +
    `ya_existentes=${c.existing} cerrados_pre_ia=${c.closedPreAi} skipped_closed_before_ai=${c.closed + c.closedPreAi} ` +
    `promovidas=${c.promoted} nuevas=${c.newTenders} a_ia=${c.toAi} guardadas=${c.saved}`
  )
}
