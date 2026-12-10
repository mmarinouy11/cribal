// Whether the proposal text predates the current quote: some quote line was
// saved after the text was generated, so its economic section may no longer
// match the table. Quote lines are never deleted by the UI (an emptied line is
// kept), so every change — removals included — leaves an updatedAt. Pure.

export function quoteChangedAfterText(
  proposal: { fullText: string | null; generatedAt: Date } | null,
  quoteLines: readonly { updatedAt: string | Date }[]
): boolean {
  if (!proposal?.fullText?.trim()) return false
  const generated = proposal.generatedAt.getTime()
  return quoteLines.some((l) => new Date(l.updatedAt).getTime() > generated)
}
