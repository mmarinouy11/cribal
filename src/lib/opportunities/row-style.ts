// Shared muted styling for a "closed" opportunity row, so every list that keeps
// closed opportunities listed (tablero "recientes", /oportunidades, run detail)
// mutes them the same way. Colors over opacity: slate-500 text on a slate-50 row
// stays >= 4.5:1 (WCAG AA), and the badges switch to their gray variants.

export const CLOSED_ROW_BG = 'bg-[#f8fafc]' // slate-50 row background
export const CLOSED_TEXT = 'text-[#64748b]' // slate-500, AA on slate-50

export interface ClosedRowStyle {
  /** Extra class for the row element (muted background when closed, else none). */
  row: string
  /** Text color class for organismo/title/date cells (empty when open). */
  text: string
}

/**
 * Row styling for a (possibly closed) opportunity. When closed, the row gets a
 * muted background and the text cells a slate-500 color; when open, both are empty
 * so the caller keeps its own classes.
 */
export function closedRowStyle(closed: boolean): ClosedRowStyle {
  return closed ? { row: CLOSED_ROW_BG, text: CLOSED_TEXT } : { row: '', text: '' }
}
