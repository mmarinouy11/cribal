'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { OpportunityStatus, OpportunityOutcome } from '@prisma/client'
import { Button } from '@/components/ui/button'
import { Toast, type ToastType } from '@/components/ui/toast'
import { OUTCOME_META, statusLabel } from '@/lib/opportunities/opportunity-status'
import {
  advanceOpportunity,
  dismissOpportunity,
  registerOutcome,
} from '@/lib/actions/opportunities'

type AdvanceTarget = 'PROCESANDO' | 'PENDIENTE_RESPUESTA' | 'OFERTADA' | 'NUEVA'

interface OpportunityActionsProps {
  id: string
  status: OpportunityStatus
  outcome: OpportunityOutcome | null
  closingHasPassed: boolean
  // On a closed/adjudicated ficha the primary CTA ("Procesar") is demoted to a
  // secondary (outline) button so it does not invite bidding; it stays available.
  demotePrimaryCta?: boolean
}

const DISMISS_REASONS = [
  'No es nuestro rubro',
  'Requisitos técnicos que no cumplimos',
  'Precio estimado fuera de mercado',
  'Plazo de ejecución inviable',
  'Ya tiene un proveedor establecido',
  'Otro motivo',
]

const AUTO_CLOSING: OpportunityStatus[] = [
  OpportunityStatus.NUEVA,
  OpportunityStatus.PROCESANDO,
  OpportunityStatus.PENDIENTE_RESPUESTA,
]

export function OpportunityActions({
  id,
  status,
  outcome,
  closingHasPassed,
  demotePrimaryCta = false,
}: OpportunityActionsProps) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [toast, setToast] = useState<{ message: string; type: ToastType } | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [comment, setComment] = useState('')

  // Computed CERRADA: an auto-closing status whose closing instant has passed.
  const computedClosed = AUTO_CLOSING.includes(status) && closingHasPassed

  function errorToast(error: unknown, fallback: string) {
    const message = error instanceof Error && error.message ? error.message : fallback
    setToast({ message, type: 'error' })
  }

  function advance(target: AdvanceTarget) {
    startTransition(async () => {
      try {
        await advanceOpportunity(id, target)
        router.refresh()
      } catch (error) {
        errorToast(error, 'No se pudo actualizar la oportunidad')
      }
    })
  }

  function setOutcome(result: OpportunityOutcome) {
    startTransition(async () => {
      try {
        await registerOutcome(id, result)
        router.refresh()
      } catch (error) {
        errorToast(error, 'No se pudo registrar el resultado')
      }
    })
  }

  function confirmDismiss() {
    if (!reason) return
    startTransition(async () => {
      try {
        await dismissOpportunity(id, reason, comment)
        setDialogOpen(false)
        setReason('')
        setComment('')
        router.refresh()
      } catch (error) {
        errorToast(error, 'No se pudo desestimar la oportunidad')
      }
    })
  }

  const dismissButton = (
    <Button variant="secondary" onClick={() => setDialogOpen(true)} disabled={isPending}>
      <i className="ti ti-x" aria-hidden />
      Desestimar
    </Button>
  )

  const ofertadaButton = (
    <Button variant="primary" onClick={() => advance('OFERTADA')} disabled={isPending}>
      <i className="ti ti-send" aria-hidden />
      Marcar como ofertada
    </Button>
  )

  const registrarResultado = (
    <div className="space-y-2">
      {closingHasPassed && (
        <p className="text-sm font-medium text-[#92400e]">
          Este llamado cerró. ¿Cómo terminó tu oferta?
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-[#6b7280]">
          Registrar resultado
        </span>
        {(Object.keys(OUTCOME_META) as OpportunityOutcome[]).map((result) => (
          <Button
            key={result}
            variant="secondary"
            onClick={() => setOutcome(result)}
            disabled={isPending}
          >
            {OUTCOME_META[result].label}
          </Button>
        ))}
        <button
          type="button"
          onClick={() => advance('PROCESANDO')}
          disabled={isPending}
          className="text-xs text-[#06b6d4] hover:underline disabled:opacity-60"
        >
          Volver a procesando
        </button>
      </div>
    </div>
  )

  function renderButtons() {
    // Computed CERRADA (not stored): user may still register a late bid or dismiss.
    if (computedClosed) {
      return (
        <div className="flex flex-col items-end gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" onClick={() => advance('OFERTADA')} disabled={isPending}>
              <i className="ti ti-send" aria-hidden />
              Marcar como ofertada
            </Button>
            {dismissButton}
          </div>
          <span className="text-[11px] text-[#94a3b8]">Estaba en: {statusLabel(status)}</span>
        </div>
      )
    }

    switch (status) {
      case 'NUEVA':
        return (
          <>
            <Button
              variant={demotePrimaryCta ? 'secondary' : 'primary'}
              onClick={() => advance('PROCESANDO')}
              disabled={isPending}
            >
              <i className="ti ti-eye" aria-hidden />
              Procesar
            </Button>
            {dismissButton}
          </>
        )
      case 'PROCESANDO':
        return (
          <>
            <Button
              variant="secondary"
              onClick={() => advance('PENDIENTE_RESPUESTA')}
              disabled={isPending}
            >
              <i className="ti ti-clock-question" aria-hidden />
              Esperar respuesta del organismo
            </Button>
            {ofertadaButton}
            {dismissButton}
          </>
        )
      case 'PENDIENTE_RESPUESTA':
        return (
          <>
            <Button variant="secondary" onClick={() => advance('PROCESANDO')} disabled={isPending}>
              <i className="ti ti-arrow-back-up" aria-hidden />
              Volver a procesando
            </Button>
            {ofertadaButton}
            {dismissButton}
          </>
        )
      case 'OFERTADA':
        return registrarResultado
      case 'CERRADA':
        return (
          <Button variant="secondary" onClick={() => advance('OFERTADA')} disabled={isPending}>
            <i className="ti ti-arrow-back-up" aria-hidden />
            Reabrir
          </Button>
        )
      case 'DESESTIMADA':
        return (
          <Button variant="secondary" onClick={() => advance('NUEVA')} disabled={isPending}>
            <i className="ti ti-arrow-back-up" aria-hidden />
            Reabrir
          </Button>
        )
      default:
        return null
    }
  }

  const showStatusHelp = status === OpportunityStatus.NUEVA && !computedClosed

  return (
    <div className="rounded-xl border border-[#e0f2fe] bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-[#6b7280]">Estado</span>
          <OpportunityStatusTag status={status} outcome={outcome} computedClosed={computedClosed} />
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">{renderButtons()}</div>
      </div>

      {showStatusHelp && (
        <p className="mt-2 text-xs text-[#6b7280]">
          Marcá que estás trabajando esta oportunidad: te avisamos por mail cuando se acerque el
          cierre.
        </p>
      )}

      {dialogOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => !isPending && setDialogOpen(false)}
        >
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-semibold text-[#0c1e3c]">Desestimar oportunidad</h3>
            <p className="mt-1 text-sm text-[#6b7280]">¿Por qué descartás esta oportunidad?</p>

            <div className="mt-4 space-y-2">
              {DISMISS_REASONS.map((r) => (
                <label key={r} className="flex cursor-pointer items-center gap-2 text-sm text-[#0c1e3c]">
                  <input
                    type="radio"
                    name="dismiss-reason"
                    value={r}
                    checked={reason === r}
                    onChange={() => setReason(r)}
                    className="accent-[#06b6d4]"
                  />
                  {r}
                </label>
              ))}
            </div>

            <label className="mt-4 block text-sm font-medium text-[#6b7280]">
              Comentarios adicionales (opcional)
              <textarea
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                rows={3}
                className="mt-1 w-full rounded-lg border border-[#e0f2fe] px-3 py-2 text-sm text-[#0c1e3c] focus:border-[#06b6d4] focus:outline-none"
              />
            </label>

            <div className="mt-5 flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setDialogOpen(false)} disabled={isPending}>
                Cancelar
              </Button>
              <Button variant="danger" onClick={confirmDismiss} disabled={isPending || !reason}>
                Desestimar oportunidad
              </Button>
            </div>
          </div>
        </div>
      )}

      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </div>
  )
}

/** Status tag inside the actions bar: shows the effective state (and outcome). */
function OpportunityStatusTag({
  status,
  outcome,
  computedClosed,
}: {
  status: OpportunityStatus
  outcome: OpportunityOutcome | null
  computedClosed: boolean
}) {
  const effective = computedClosed ? OpportunityStatus.CERRADA : status
  const label =
    effective === OpportunityStatus.CERRADA && outcome
      ? `Cerrada · ${OUTCOME_META[outcome].label}`
      : statusLabel(effective)
  return (
    <span className="inline-flex items-center rounded-full bg-[#f1f5f9] px-2.5 py-0.5 text-[11px] font-medium text-[#334155]">
      {label}
    </span>
  )
}
