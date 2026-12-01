import { isOpportunityClosed } from '@/lib/opportunities/active'

/**
 * Small muted "Cerrada" badge for an opportunity whose closing instant is already
 * past (Montevideo convention, via isOpportunityClosed). Renders nothing when the
 * closing date is unknown (null) or still in the future, so callers can drop it
 * beside the status badge unconditionally. It is intentionally neutral (slate, no
 * red/orange) — a closed row must never look urgent.
 */
export function ClosedBadge({ closingDate, now }: { closingDate: Date | null; now?: Date }) {
  if (!isOpportunityClosed(closingDate, now)) return null
  return (
    <span
      className="inline-flex items-center rounded-full bg-[#f1f5f9] px-2.5 py-0.5 text-[11px] font-medium text-[#64748b]"
      title="El plazo de recepción de ofertas ya cerró"
      aria-label="Oportunidad cerrada"
    >
      Cerrada
    </span>
  )
}
