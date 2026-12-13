'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { OpportunityStatus, OpportunityOutcome } from '@prisma/client'
import { Button } from '@/components/ui/button'
import { Toast, type ToastType } from '@/components/ui/toast'
import { useCanManage } from '@/components/company/read-only-context'
import { DismissDialog } from '@/components/opportunity/dismiss-dialog'
import { OUTCOME_META, statusLabel } from '@/lib/opportunities/opportunity-status'
import {
  advanceOpportunity,
  dismissOpportunity,
  registerOutcome,
} from '@/lib/actions/opportunities'
import type { ActionResult } from '@/lib/authz/action-result'

type AdvanceTarget = 'PROCESANDO' | 'PENDIENTE_RESPUESTA' | 'OFERTADA' | 'NUEVA'

interface OpportunityActionsProps {
  id: string
  status: OpportunityStatus
  /** The registered result of a closed opportunity (manual or automatic). */
  outcome?: OpportunityOutcome | null
  closingHasPassed: boolean
  // On a closed/adjudicated ficha the primary CTA ("Procesar") is demoted to a
  // secondary (outline) button so it does not invite bidding; it stays available.
  demotePrimaryCta?: boolean
}

/** Tooltip of "Procesar" (it used to be a line of help under the buttons). */
const STATUS_HELP = 'Marcá que estás trabajando esta oportunidad: te avisamos por mail cuando se acerque el cierre.'

const AUTO_CLOSING: OpportunityStatus[] = [
  OpportunityStatus.NUEVA,
  OpportunityStatus.PROCESANDO,
  OpportunityStatus.PENDIENTE_RESPUESTA,
]

export function OpportunityActions({
  id,
  status,
  outcome = null,
  closingHasPassed,
  demotePrimaryCta = false,
}: OpportunityActionsProps) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [toast, setToast] = useState<{ message: string; type: ToastType } | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  const canManage = useCanManage()

  // Computed CERRADA: an auto-closing status whose closing instant has passed.
  const computedClosed = AUTO_CLOSING.includes(status) && closingHasPassed

  // Access and business errors come back as results (Spanish message); only an
  // unexpected failure throws, and then the generic fallback is shown.
  function run(action: () => Promise<ActionResult>, fallback: string, onDone?: () => void) {
    startTransition(async () => {
      try {
        const result = await action()
        if (!result.ok) {
          setToast({ message: result.message, type: 'error' })
          return
        }
        onDone?.()
        router.refresh()
      } catch {
        setToast({ message: fallback, type: 'error' })
      }
    })
  }

  function advance(target: AdvanceTarget) {
    run(() => advanceOpportunity(id, target), 'No se pudo actualizar la oportunidad')
  }

  function setOutcome(result: OpportunityOutcome) {
    run(() => registerOutcome(id, result), 'No se pudo registrar el resultado')
  }

  function confirmDismiss(reason: string, comment: string) {
    if (!reason) return
    run(() => dismissOpportunity(id, reason, comment), 'No se pudo desestimar la oportunidad', () =>
      setDialogOpen(false)
    )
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
        <div className="flex flex-col items-start gap-1 sm:items-end">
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
              title={STATUS_HELP}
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
          <div className="flex flex-col items-start gap-2 sm:items-end">
            <Button variant="secondary" onClick={() => advance('OFERTADA')} disabled={isPending}>
              <i className="ti ti-arrow-back-up" aria-hidden />
              Reabrir
            </Button>
            {/* Correct the result by hand (sets it as manual: the follow-up never changes it again). */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-[#6b7280]">
                {outcome ? 'Corregir resultado' : 'Registrar resultado'}
              </span>
              {(Object.keys(OUTCOME_META) as OpportunityOutcome[])
                .filter((result) => result !== outcome)
                .map((result) => (
                  <button
                    key={result}
                    type="button"
                    onClick={() => setOutcome(result)}
                    disabled={isPending}
                    className="rounded-md border border-[#e2e8f0] px-2 py-0.5 text-xs text-[#334155] hover:bg-[#f8fafc] disabled:opacity-60"
                  >
                    {OUTCOME_META[result].label}
                  </button>
                ))}
            </div>
          </div>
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

  // Read-only (viewer or admin "ver como"): no status actions at all.
  if (!canManage) return null

  return (
    <div>
      {/* The stepper beside it shows the current state: this is just the actions. */}
      <div className="flex flex-wrap items-start justify-start gap-2 sm:justify-end">{renderButtons()}</div>

      <DismissDialog
        open={dialogOpen}
        isPending={isPending}
        onClose={() => setDialogOpen(false)}
        onConfirm={confirmDismiss}
      />

      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </div>
  )
}
