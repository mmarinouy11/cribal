'use client'

import { useEffect, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import type { BillingCycle, PlanCode, SubscriptionStatus } from '@prisma/client'
import { manageSubscription } from '@/lib/actions/admin'
import type { SubscriptionOperation } from '@/lib/subscriptions/admin-ops'
import { Button } from '@/components/ui/button'
import { Toast, type ToastType } from '@/components/ui/toast'
import { pickerDateLabel } from '@/lib/subscriptions/display'

interface SubscriptionManagerProps {
  organizationId: string
  organizationName: string
  plan: PlanCode
  status: SubscriptionStatus
  /** "YYYY-MM-DD" of the trial end in Montevideo, for the date picker. */
  trialEndDate: string | null
  courtesy: boolean
}

const PLAN_OPTIONS: { value: PlanCode; label: string }[] = [
  { value: 'EMPRESA', label: 'Empresa' },
  { value: 'SOCIO', label: 'Socio' },
  { value: 'SOCIO_RED', label: 'Socio Red' },
]

interface Pending {
  operation: SubscriptionOperation
  question: string
  danger?: boolean
}

/** "Gestionar" dialog of one organization's subscription (platform admin). */
export function SubscriptionManager(props: SubscriptionManagerProps) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [cycle, setCycle] = useState<BillingCycle>('MONTHLY')
  const [date, setDate] = useState(props.trialEndDate ?? '')
  const [plan, setPlan] = useState<PlanCode>(props.plan)
  const [pending, setPending] = useState<Pending | null>(null)
  const [isPending, startTransition] = useTransition()
  const [toast, setToast] = useState<{ message: string; type: ToastType } | null>(null)

  useEffect(() => {
    if (!open) return
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape' || isPending) return
      // Escape steps back from the confirmation first, then closes.
      if (pending) setPending(null)
      else setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, pending, isPending])

  function ask(operation: SubscriptionOperation, question: string, danger = false) {
    setPending({ operation, question, danger })
  }

  function run() {
    if (!pending) return
    const { operation } = pending
    startTransition(async () => {
      try {
        const result = await manageSubscription(props.organizationId, operation)
        setPending(null)
        if (!result.ok) {
          setToast({ message: result.message, type: 'error' })
          return
        }
        setToast({ message: 'Suscripción actualizada', type: 'success' })
        router.refresh()
      } catch {
        setPending(null)
        setToast({ message: 'No se pudo actualizar la suscripción', type: 'error' })
      }
    })
  }

  const canceled = props.status === 'CANCELED' || props.status === 'EXPIRED'
  const section = 'space-y-2 border-t border-[#e0f2fe] pt-4'
  const label = 'text-xs font-semibold uppercase tracking-[0.4px] text-[#94a3b8]'
  const select =
    'rounded-lg border border-[#e0f2fe] bg-white px-2 py-1.5 text-sm text-[#0c1e3c] focus:border-[#06b6d4] focus:outline-none'

  return (
    <>
      <Button variant="secondary" size="xs" onClick={() => setOpen(true)}>
        Gestionar
      </Button>
      {open && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-[#0c1e3c]/40 px-4"
          onClick={() => !pending && !isPending && setOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={`subs-${props.organizationId}`}
            className="max-h-[90vh] w-full max-w-md space-y-4 overflow-y-auto rounded-xl bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <h2 id={`subs-${props.organizationId}`} className="min-w-0 break-words text-lg font-semibold text-[#0c1e3c]">
                {props.organizationName}
              </h2>
              <button
                type="button"
                aria-label="Cerrar"
                disabled={isPending}
                onClick={() => {
                  setPending(null)
                  setOpen(false)
                }}
                className="text-[#94a3b8] hover:text-[#0c1e3c]"
              >
                <i className="ti ti-x" aria-hidden />
              </button>
            </div>

            {pending ? (
              // Inline confirmation step: one modal layer; the question wraps.
              <div className="space-y-4 border-t border-[#e0f2fe] pt-4">
                <h3 className="text-sm font-semibold text-[#0c1e3c]">Confirmar</h3>
                <p className="whitespace-normal break-words text-sm text-[#334155] [overflow-wrap:anywhere]">
                  {pending.question}
                </p>
                <div className="flex flex-wrap justify-end gap-2">
                  <Button variant="secondary" size="sm" disabled={isPending} onClick={() => setPending(null)}>
                    Volver
                  </Button>
                  <Button variant={pending.danger ? 'danger' : 'primary'} size="sm" disabled={isPending} onClick={run}>
                    {isPending ? 'Guardando…' : 'Confirmar'}
                  </Button>
                </div>
              </div>
            ) : (
              <>
              <div className="space-y-2">
                <div className={label}>Activar</div>
                <div className="flex items-center gap-2">
                  <select aria-label="Facturación" value={cycle} onChange={(e) => setCycle(e.target.value as BillingCycle)} className={select}>
                    <option value="MONTHLY">Mensual</option>
                    <option value="ANNUAL">Anual</option>
                  </select>
                  <Button
                    size="sm"
                    onClick={() =>
                      ask(
                        { op: 'activate', cycle },
                        `¿Activar ${props.organizationName} con facturación ${cycle === 'MONTHLY' ? 'mensual' : 'anual'}?`
                      )
                    }
                  >
                    Activar
                  </Button>
                </div>
              </div>

              <div className={section}>
                <div className={label}>Extender prueba</div>
                <div className="flex gap-2">
                  {([7, 14, 30] as const).map((days) => (
                    <Button
                      key={days}
                      variant="secondary"
                      size="sm"
                      onClick={() => ask({ op: 'extend', days }, `¿Extender la prueba de ${props.organizationName} ${days} días?`)}
                    >
                      +{days} días
                    </Button>
                  ))}
                </div>
              </div>

              <div className={section}>
                <div className={label}>Editar prueba</div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="date"
                    aria-label="Fin de la prueba (hora de Montevideo)"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className={select}
                  />
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!date}
                    onClick={() =>
                      ask({ op: 'setTrialEnd', date }, `¿Fijar el fin de la prueba de ${props.organizationName} el ${pickerDateLabel(date)} (23:59, Montevideo)?`)
                    }
                  >
                    Guardar fecha
                  </Button>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    ask(
                      { op: 'standardTrial' },
                      `¿Dar a ${props.organizationName} una prueba estándar desde hoy (${props.plan === 'EMPRESA' ? '14' : '30'} días)?`
                    )
                  }
                >
                  Prueba estándar desde hoy
                </Button>
                <label className="flex items-center gap-2 text-sm text-[#0c1e3c]">
                  <input
                    type="checkbox"
                    checked={props.courtesy}
                    onChange={(e) =>
                      ask(
                        { op: 'setCourtesy', courtesy: e.target.checked },
                        e.target.checked
                          ? `¿Marcar ${props.organizationName} como cuenta de cortesía?`
                          : `¿Quitar la cortesía de ${props.organizationName}?`
                      )
                    }
                  />
                  Cuenta de cortesía
                </label>
              </div>

              <div className={section}>
                <div className={label}>Cambiar plan</div>
                <div className="flex items-center gap-2">
                  <select aria-label="Plan" value={plan} onChange={(e) => setPlan(e.target.value as PlanCode)} className={select}>
                    {PLAN_OPTIONS.map((p) => (
                      <option key={p.value} value={p.value}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={plan === props.plan}
                    onClick={() => ask({ op: 'changePlan', plan }, `¿Cambiar el plan de ${props.organizationName}?`)}
                  >
                    Cambiar
                  </Button>
                </div>
              </div>

              <div className={section}>
                {canceled ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => ask({ op: 'reactivate' }, `¿Reactivar ${props.organizationName}?`)}
                  >
                    Reactivar
                  </Button>
                ) : (
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => ask({ op: 'cancel' }, `¿Cancelar la suscripción de ${props.organizationName}? Queda en solo lectura.`, true)}
                  >
                    Cancelar suscripción
                  </Button>
                )}
              </div>
              </>
            )}
          </div>
        </div>
      )}
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </>
  )
}
