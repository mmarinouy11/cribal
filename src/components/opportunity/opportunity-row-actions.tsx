'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { OpportunityStatus, OpportunityOutcome } from '@prisma/client'
import { Toast, type ToastType } from '@/components/ui/toast'
import { useCanManage } from '@/components/company/read-only-context'
import { DismissDialog } from '@/components/opportunity/dismiss-dialog'
import { OUTCOME_META } from '@/lib/opportunities/opportunity-status'
import {
  advanceOpportunity,
  dismissOpportunity,
  registerOutcome,
} from '@/lib/actions/opportunities'
import type { ActionResult } from '@/lib/authz/action-result'

// One quick action per row, by EFFECTIVE status, plus a "Desestimar" icon where
// valid. Optimistic via useTransition; Spanish error toast on failure.

const DISMISSABLE: OpportunityStatus[] = [
  OpportunityStatus.NUEVA,
  OpportunityStatus.PROCESANDO,
  OpportunityStatus.PENDIENTE_RESPUESTA,
]

export function OpportunityRowActions({
  id,
  effectiveStatus,
}: {
  id: string
  effectiveStatus: OpportunityStatus
}) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [toast, setToast] = useState<{ message: string; type: ToastType } | null>(null)
  const [dismissOpen, setDismissOpen] = useState(false)
  const [resultadoOpen, setResultadoOpen] = useState(false)
  const canManage = useCanManage()

  // Access and business errors come back as results (Spanish message); only an
  // unexpected failure throws, and then the generic fallback is shown.
  function run(action: () => Promise<ActionResult>, fallback: string) {
    startTransition(async () => {
      try {
        const result = await action()
        if (!result.ok) {
          setToast({ message: result.message, type: 'error' })
          return
        }
        router.refresh()
      } catch {
        setToast({ message: fallback, type: 'error' })
      }
    })
  }

  // Keep the row's click-through navigation from firing on action clicks.
  function stop(e: React.MouseEvent) {
    e.stopPropagation()
  }

  const btn =
    'rounded-lg border border-[#e0f2fe] bg-white px-2.5 py-1 text-xs font-medium text-[#0c1e3c] hover:bg-[#f0f9ff] disabled:opacity-60'

  function quickAction() {
    switch (effectiveStatus) {
      case 'NUEVA':
        return (
          <button
            type="button"
            className={btn}
            disabled={isPending}
            onClick={(e) => {
              stop(e)
              run(() => advanceOpportunity(id, 'PROCESANDO'), 'No se pudo actualizar')
            }}
          >
            Procesar
          </button>
        )
      case 'PROCESANDO':
      case 'PENDIENTE_RESPUESTA':
        return (
          <button
            type="button"
            className={btn}
            disabled={isPending}
            onClick={(e) => {
              stop(e)
              run(() => advanceOpportunity(id, 'OFERTADA'), 'No se pudo actualizar')
            }}
          >
            Ofertada
          </button>
        )
      case 'OFERTADA':
        return (
          <div className="relative">
            <button
              type="button"
              className={btn}
              disabled={isPending}
              onClick={(e) => {
                stop(e)
                setResultadoOpen((v) => !v)
              }}
            >
              Resultado ▾
            </button>
            {resultadoOpen && (
              <div
                className="absolute right-0 z-10 mt-1 flex flex-col gap-1 rounded-lg border border-[#e0f2fe] bg-white p-1 shadow-md"
                onClick={stop}
              >
                {(Object.keys(OUTCOME_META) as OpportunityOutcome[]).map((result) => (
                  <button
                    key={result}
                    type="button"
                    className="rounded px-3 py-1 text-left text-xs text-[#0c1e3c] hover:bg-[#f0f9ff]"
                    disabled={isPending}
                    onClick={(e) => {
                      stop(e)
                      setResultadoOpen(false)
                      run(() => registerOutcome(id, result), 'No se pudo registrar el resultado')
                    }}
                  >
                    {OUTCOME_META[result].label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )
      default:
        return null
    }
  }

  // Read-only (viewer or admin "ver como"): the status badge alone.
  if (!canManage) return null

  return (
    <div className="flex items-center gap-1.5" onClick={stop}>
      {quickAction()}
      {DISMISSABLE.includes(effectiveStatus) && (
        <button
          type="button"
          className="rounded-lg border border-transparent px-1.5 py-1 text-[#94a3b8] hover:border-[#fecaca] hover:bg-[#fef2f2] hover:text-[#dc2626] disabled:opacity-60"
          aria-label="Desestimar"
          title="Desestimar"
          disabled={isPending}
          onClick={(e) => {
            stop(e)
            setDismissOpen(true)
          }}
        >
          <i className="ti ti-x" aria-hidden />
        </button>
      )}

      <DismissDialog
        open={dismissOpen}
        isPending={isPending}
        onClose={() => setDismissOpen(false)}
        onConfirm={(reason, comment) => {
          if (!reason) return
          setDismissOpen(false)
          run(() => dismissOpportunity(id, reason, comment), 'No se pudo desestimar')
        }}
      />

      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </div>
  )
}
