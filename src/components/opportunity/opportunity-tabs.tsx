import Link from 'next/link'
import { cn } from '@/lib/cn'

export type OpportunityTab = 'activas' | 'cerradas' | 'desestimadas' | 'todas'

export const OPPORTUNITY_TABS: OpportunityTab[] = ['activas', 'cerradas', 'desestimadas', 'todas']

const TAB_LABELS: Record<OpportunityTab, string> = {
  activas: 'Activas',
  cerradas: 'Cerradas',
  desestimadas: 'Desestimadas',
  todas: 'Todas',
}

/**
 * Tabs for the opportunities list. Switching a tab keeps the shared filters
 * (minScore, category, q, orden) and drops the activas-only sub-filters.
 */
export function OpportunityTabs({
  current,
  counts,
  keep,
}: {
  current: OpportunityTab
  counts: Record<OpportunityTab, number>
  keep: Record<string, string | undefined>
}) {
  function href(tab: OpportunityTab): string {
    const sp = new URLSearchParams()
    for (const [key, value] of Object.entries(keep)) {
      if (value) sp.set(key, value)
    }
    sp.set('tab', tab)
    return `/oportunidades?${sp.toString()}`
  }

  return (
    <div className="flex flex-wrap gap-1 border-b border-[#e0f2fe]">
      {OPPORTUNITY_TABS.map((tab) => {
        const active = tab === current
        return (
          <Link
            key={tab}
            href={href(tab)}
            className={cn(
              'flex items-center gap-2 border-b-2 px-3 py-2 text-sm font-medium transition-colors',
              active
                ? 'border-[#06b6d4] text-[#0c1e3c]'
                : 'border-transparent text-[#6b7280] hover:text-[#0c1e3c]'
            )}
          >
            {TAB_LABELS[tab]}
            <span
              className={cn(
                'rounded-full px-1.5 py-0.5 text-[11px] font-semibold',
                active ? 'bg-[#e0f2fe] text-[#0e7490]' : 'bg-[#f1f5f9] text-[#94a3b8]'
              )}
            >
              {counts[tab]}
            </span>
          </Link>
        )
      })}
    </div>
  )
}
