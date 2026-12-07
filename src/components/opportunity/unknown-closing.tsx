import { UNKNOWN_CLOSING_LABEL } from '@/lib/opportunities/closing-evidence'

/**
 * The "Cierra" cell when ARCE did not give us a closing date: never presented
 * as a normal open call. Two short lines in lists.
 */
export function UnknownClosing() {
  const [what, action] = UNKNOWN_CLOSING_LABEL.split(' · ')
  return (
    <div className="leading-tight" title={UNKNOWN_CLOSING_LABEL}>
      <div className="text-xs font-medium text-[#b45309]">{what}</div>
      <div className="text-[11px] text-[#94a3b8]">{action}</div>
    </div>
  )
}
