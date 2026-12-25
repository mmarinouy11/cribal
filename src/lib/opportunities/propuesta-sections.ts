import type { OpportunityStatus } from '@prisma/client'

// MKT3c: which blocks of the Propuesta tab an opportunity shows by its state.
// Once the call is closed (CERRADA, with or without a result) there is nothing
// left to prepare: no "Gestiones para presentarte", no proposal editor and no
// proposal assistant. A proposal saved before stays readable. "Mi cotización"
// always shows, to record or look up the prices. Pure.

export interface PropuestaSections {
  /** "Gestiones para presentarte" (the pliego's checklist). */
  checklist: boolean
  /** The proposal editor with its assistant, a read-only saved proposal, or nothing. */
  proposal: 'editor' | 'saved' | 'none'
  quote: true
}

/** `status` is the effective one (an open status whose closing passed reads CERRADA). */
export function propuestaSections(status: OpportunityStatus, savedProposal: string | null): PropuestaSections {
  if (status !== 'CERRADA') return { checklist: true, proposal: 'editor', quote: true }
  return { checklist: false, proposal: savedProposal?.trim() ? 'saved' : 'none', quote: true }
}
