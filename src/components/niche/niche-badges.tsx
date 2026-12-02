import { NicheCategory, NicheStatus, FailureType } from '@prisma/client'
import { cn } from '@/lib/cn'
import { NICHE_CATEGORY_LABELS } from '@/lib/niches/labels'

/**
 * Whether a niche's label was built from its object description. Mirrors
 * `buildLabel` in `pipeline/niches.ts`, which uses the object description first
 * (so the label already contains it, truncated) and only falls back to the item
 * name / feed title when there is none. UI uses this to avoid showing the
 * description twice.
 */
export function labelBuiltFromObject(niche: { objectDescription: string | null }): boolean {
  return Boolean(niche.objectDescription?.trim())
}

// ---------------------------------------------------------------------------
// Category (NUCLEO / ADYACENTE — FUERA never reaches the UI)
// ---------------------------------------------------------------------------

interface CategoryMeta {
  label: string
  className: string
}

export const NICHE_CATEGORY_META: Record<NicheCategory, CategoryMeta> = {
  NUCLEO: { label: NICHE_CATEGORY_LABELS.NUCLEO, className: 'bg-[#cffafe] text-[#0e7490]' },
  ADYACENTE: { label: NICHE_CATEGORY_LABELS.ADYACENTE, className: 'bg-[#ede9fe] text-[#5b21b6]' },
  FUERA: { label: NICHE_CATEGORY_LABELS.FUERA, className: 'bg-[#f1f5f9] text-[#94a3b8]' },
}

export const NICHE_CATEGORY_OPTIONS: { value: NicheCategory; label: string }[] = [
  { value: NicheCategory.NUCLEO, label: NICHE_CATEGORY_LABELS.NUCLEO },
  { value: NicheCategory.ADYACENTE, label: NICHE_CATEGORY_LABELS.ADYACENTE },
]

export function NicheCategoryBadge({ category }: { category: NicheCategory }) {
  const meta = NICHE_CATEGORY_META[category]
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-medium',
        meta.className
      )}
    >
      {meta.label}
    </span>
  )
}

// ---------------------------------------------------------------------------
// Failure type tags
// ---------------------------------------------------------------------------

export function FailureTypeTag({ type, count }: { type: FailureType; count: number }) {
  const isDesierta = type === 'DESIERTA'
  const label = isDesierta ? 'Desierta' : 'Ofertas rechazadas'
  const className = isDesierta ? 'bg-[#fef3c7] text-[#92400e]' : 'bg-[#fee2e2] text-[#991b1b]'
  if (count <= 0) return null
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-medium',
        className
      )}
    >
      {label} ×{count}
    </span>
  )
}

export function RecallTag() {
  return (
    <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded-md bg-[#cffafe] px-2 py-0.5 text-[11px] font-medium text-[#0e7490]">
      Re-llamado probable
    </span>
  )
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

export const NICHE_STATUS_META: Record<NicheStatus, string> = {
  NUEVO: 'Nuevo',
  EXPLORANDO: 'Explorando',
  DESCARTADO: 'Descartado',
  ARCHIVADO: 'Archivado',
}

export const NICHE_STATUS_OPTIONS: { value: NicheStatus; label: string }[] = Object.entries(
  NICHE_STATUS_META
).map(([value, label]) => ({ value: value as NicheStatus, label }))

// Soft-filled, no border: a status badge must read as a label, not as an (outlined)
// button — the Explorar/Descartar/etc. actions are the outlined controls.
const NICHE_STATUS_BADGE_CLASS: Record<NicheStatus, string> = {
  NUEVO: 'bg-[#e0f2fe] text-[#0e7490]',
  EXPLORANDO: 'bg-[#fef9c3] text-[#854d0e]',
  DESCARTADO: 'bg-[#f1f5f9] text-[#94a3b8]',
  ARCHIVADO: 'bg-[#f1f5f9] text-[#94a3b8]',
}

export function NicheStatusBadge({ status }: { status: NicheStatus }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium',
        NICHE_STATUS_BADGE_CLASS[status]
      )}
    >
      {NICHE_STATUS_META[status]}
    </span>
  )
}
