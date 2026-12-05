'use client'

import { useEffect, useRef, useState } from 'react'
import { OpportunityStatus } from '@prisma/client'
import { CanManageProvider } from '@/components/company/read-only-context'
import { OpportunityRowActions } from '@/components/opportunity/opportunity-row-actions'

// Quick actions on a grouped row of "Todas mis empresas" (M6). The status is
// per company, so the actions are too: with one company they act directly;
// with 2+ a small chooser lists each company with its own actions. `canManage`
// is computed per company on the server (role + plan); the server actions
// still authorize every record on their own.

// Statuses with a quick action (Procesar / Ofertada / Resultado / Desestimar).
const ACTIONABLE: OpportunityStatus[] = [
  OpportunityStatus.NUEVA,
  OpportunityStatus.PROCESANDO,
  OpportunityStatus.PENDIENTE_RESPUESTA,
  OpportunityStatus.OFERTADA,
]

export interface CompanyRowAction {
  id: string
  companyName: string
  effectiveStatus: OpportunityStatus
  canManage: boolean
}

export function ConsolidatedRowActions({ entries }: { entries: CompanyRowAction[] }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const manageable = entries.filter((e) => e.canManage && ACTIONABLE.includes(e.effectiveStatus))

  useEffect(() => {
    if (!open) return
    function onDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  if (manageable.length === 0) return null

  if (entries.length === 1) {
    const only = manageable[0]
    return (
      <CanManageProvider value>
        <OpportunityRowActions id={only.id} effectiveStatus={only.effectiveStatus} />
      </CanManageProvider>
    )
  }

  return (
    <div ref={ref} className="relative" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        className="rounded-lg border border-[#e0f2fe] bg-white px-2.5 py-1 text-xs font-medium text-[#0c1e3c] hover:bg-[#f0f9ff]"
        onClick={() => setOpen((v) => !v)}
      >
        Acciones ▾
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Elegí la empresa"
          className="absolute right-0 z-20 mt-1 w-max min-w-[240px] rounded-lg border border-[#e0f2fe] bg-white p-2 shadow-md"
        >
          <p className="px-1 pb-1.5 text-[11px] font-medium text-[#64748b]">Elegí la empresa</p>
          <ul className="space-y-1.5">
            {manageable.map((entry) => (
              <li key={entry.id} className="flex items-center justify-between gap-3 rounded px-1 py-1">
                <span className="max-w-[140px] truncate text-xs font-medium text-[#0c1e3c]" title={entry.companyName}>
                  {entry.companyName}
                </span>
                <CanManageProvider value>
                  <OpportunityRowActions id={entry.id} effectiveStatus={entry.effectiveStatus} />
                </CanManageProvider>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
