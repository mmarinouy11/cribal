import { BADGE_META, requirementBadge, type RequirementBadge } from '@/lib/tender-conditions/requirements'
import type { Requirement } from '@/lib/tender-conditions/schema'

const BADGE_CLASS: Record<RequirementBadge, string> = {
  EXCLUYENTE: 'bg-red-100 font-semibold text-red-700',
  OBLIGATORIO: 'bg-[#e0f2fe] text-[#075985]',
  CONDICIONAL: 'bg-orange-100 text-orange-800',
  OPCIONAL: 'bg-gray-100 text-gray-600',
}

/** One badge per requirement: Excluyente / Obligatorio / Condicional / Opcional. */
export function RequirementBadgeChip({ r }: { r: Pick<Requirement, 'exclusionary' | 'mandatory'> }) {
  const badge = requirementBadge(r)
  const meta = BADGE_META[badge]
  return (
    <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${BADGE_CLASS[badge]}`} title={meta.title}>
      {meta.label}
    </span>
  )
}
