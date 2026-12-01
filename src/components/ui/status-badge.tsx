import { OpportunityStatus, OpportunityOutcome } from '@prisma/client'
import { cn } from '@/lib/cn'
import {
  STATUS_META,
  OUTCOME_META,
  statusLabel,
  closedLabel,
} from '@/lib/opportunities/opportunity-status'

// Status label/colour live in the single source of truth (opportunity-status.ts).
export const STATUS_OPTIONS: { value: OpportunityStatus; label: string }[] = (
  Object.keys(STATUS_META) as OpportunityStatus[]
).map((value) => ({ value, label: STATUS_META[value].label }))

/**
 * Opportunity status badge. When `status` is CERRADA and an `outcome` is set, it
 * shows "Cerrada · Ganada/Perdida/Desierta" with the outcome colour. `muted`
 * drops the colour (for closed rows in lists).
 */
export function StatusBadge({
  status,
  outcome = null,
  muted = false,
}: {
  status: OpportunityStatus
  outcome?: OpportunityOutcome | null
  muted?: boolean
}) {
  const withOutcome = status === OpportunityStatus.CERRADA && outcome !== null
  const label = withOutcome ? closedLabel(outcome) : statusLabel(status)
  const colour = muted
    ? 'bg-[#f1f5f9] text-[#64748b]'
    : withOutcome
      ? OUTCOME_META[outcome].badgeClass
      : STATUS_META[status].badgeClass
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium',
        colour
      )}
    >
      {label}
    </span>
  )
}
