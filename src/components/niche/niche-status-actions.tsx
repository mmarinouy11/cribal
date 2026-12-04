'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { NicheStatus } from '@prisma/client'
import { NicheStatusBadge } from './niche-badges'
import { Toast, type ToastType } from '@/components/ui/toast'
import { useCanManage } from '@/components/company/read-only-context'
import { updateNicheStatus } from '@/lib/actions/niches'

// Niche status as a badge + buttons (replaces the old dropdown). NUEVO → "Explorar";
// EXPLORANDO → "Descartar"; both have an overflow with "Archivar"; DESCARTADO /
// ARCHIVADO → "Reabrir". Optimistic via useTransition with a Spanish error toast.

const btn =
  'rounded-lg border border-[#e0f2fe] bg-white px-2.5 py-1 text-xs font-medium text-[#0c1e3c] hover:bg-[#f0f9ff] disabled:opacity-60'

export function NicheStatusActions({ id, status }: { id: string; status: NicheStatus }) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [toast, setToast] = useState<{ message: string; type: ToastType } | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const canManage = useCanManage()

  function stop(e: React.MouseEvent) {
    e.stopPropagation()
  }

  function change(next: NicheStatus) {
    startTransition(async () => {
      try {
        const result = await updateNicheStatus(id, next)
        if (!result.ok) {
          setToast({ message: result.message, type: 'error' })
          return
        }
        router.refresh()
      } catch {
        setToast({ message: 'No se pudo actualizar', type: 'error' })
      }
    })
  }

  // Read-only (viewer or admin "ver como"): the badge alone.
  if (!canManage) return <NicheStatusBadge status={status} />

  return (
    <div className="flex items-center gap-1.5" onClick={stop}>
      <NicheStatusBadge status={status} />

      {status === NicheStatus.NUEVO && (
        <button type="button" className={btn} disabled={isPending} onClick={() => change(NicheStatus.EXPLORANDO)}>
          Explorar
        </button>
      )}

      {(status === NicheStatus.NUEVO || status === NicheStatus.EXPLORANDO) && (
        <>
          <button
            type="button"
            className="rounded-lg border border-transparent px-1.5 py-1 text-[#94a3b8] hover:border-[#fecaca] hover:bg-[#fef2f2] hover:text-[#dc2626] disabled:opacity-60"
            aria-label="Descartar"
            title="Descartar"
            disabled={isPending}
            onClick={() => change(NicheStatus.DESCARTADO)}
          >
            <i className="ti ti-x" aria-hidden />
          </button>
          <div className="relative">
            <button
              type="button"
              className="rounded-lg border border-transparent px-1.5 py-1 text-[#94a3b8] hover:bg-[#f0f9ff] hover:text-[#0c1e3c] disabled:opacity-60"
              aria-label="Más acciones"
              title="Más acciones"
              disabled={isPending}
              onClick={() => setMenuOpen((v) => !v)}
            >
              <i className="ti ti-dots" aria-hidden />
            </button>
            {menuOpen && (
              <div className="absolute right-0 z-10 mt-1 rounded-lg border border-[#e0f2fe] bg-white p-1 shadow-md">
                <button
                  type="button"
                  className="rounded px-3 py-1 text-left text-xs text-[#0c1e3c] hover:bg-[#f0f9ff]"
                  disabled={isPending}
                  onClick={() => {
                    setMenuOpen(false)
                    change(NicheStatus.ARCHIVADO)
                  }}
                >
                  Archivar
                </button>
              </div>
            )}
          </div>
        </>
      )}

      {(status === NicheStatus.DESCARTADO || status === NicheStatus.ARCHIVADO) && (
        <button type="button" className={btn} disabled={isPending} onClick={() => change(NicheStatus.NUEVO)}>
          Reabrir
        </button>
      )}

      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </div>
  )
}
