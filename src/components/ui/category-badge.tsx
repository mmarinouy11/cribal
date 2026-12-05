import { Badge } from './badge'
import { categoryLabel } from '@/lib/categories'
import { truncateAtWord } from '@/lib/format'

/** Longest category shown in a badge; longer ones end at a word with "…". */
export const CATEGORY_BADGE_MAX = 32

// Legacy fixed categories, kept only to populate the opportunities filter
// dropdown. New categories are free short Spanish labels chosen per tender.
export const CATEGORY_OPTIONS: { value: string; label: string }[] = [
  { value: 'desarrollo_software', label: 'Desarrollo' },
  { value: 'soporte_tecnico', label: 'Soporte TI' },
  { value: 'cloud', label: 'Cloud' },
  { value: 'datos_analytics', label: 'Datos' },
  { value: 'ciberseguridad', label: 'Seguridad' },
  { value: 'qa_testing', label: 'QA' },
  { value: 'servicios_gestionados', label: 'Servicios gestionados' },
  { value: 'licencias', label: 'Licencias' },
  { value: 'consultoria', label: 'Consultoría' },
]

export function CategoryBadge({ category, muted = false }: { category: string | null; muted?: boolean }) {
  const label = categoryLabel(category)
  if (!label) return <span className="text-[#6b7280]">—</span>
  const shown = truncateAtWord(label, CATEGORY_BADGE_MAX)
  // Closed rows use a neutral gray chip instead of the cyan emphasis.
  return (
    <span title={shown !== label ? label : undefined}>
      <Badge className={muted ? 'bg-[#f1f5f9] text-[#64748b]' : 'bg-[#e0f2fe] text-[#0e7490]'}>{shown}</Badge>
    </span>
  )
}
