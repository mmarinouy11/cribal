'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Toast } from '@/components/ui/toast'
import { cancelSubscription } from '@/lib/actions/billing'
import { SubscribeForm, type PeriodOption } from './subscribe-form'

/** A live card subscription: change plan / period, cancel, update the card. */
export function ManageSubscription({
  organizationId,
  planLabel,
  options,
  changeStartNote,
  accessUntilLabel,
  cardUpdateUrl,
}: {
  organizationId: string
  planLabel: string
  /** Period options for a change (the current one included, marked in its note). */
  options: PeriodOption[]
  changeStartNote: string
  /** "4 de marzo de 2027": access after cancelling. */
  accessUntilLabel: string | null
  cardUpdateUrl: string
}) {
  const router = useRouter()
  const [panel, setPanel] = useState<'none' | 'change' | 'card'>('none')
  const [confirming, setConfirming] = useState(false)
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null)
  const [isPending, startTransition] = useTransition()

  function cancel() {
    startTransition(async () => {
      const result = await cancelSubscription(organizationId)
      setConfirming(false)
      if (!result.ok) {
        setToast({ message: result.message, type: 'error' })
        return
      }
      setToast({
        message: accessUntilLabel
          ? `Listo: cancelamos tu suscripción. Seguís teniendo acceso hasta el ${accessUntilLabel}.`
          : 'Listo: cancelamos tu suscripción.',
        type: 'success',
      })
      router.refresh()
    })
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant={panel === 'change' ? 'primary' : 'secondary'} onClick={() => setPanel(panel === 'change' ? 'none' : 'change')}>
          Cambiar de plan
        </Button>
        <Button size="sm" variant={panel === 'card' ? 'primary' : 'secondary'} onClick={() => setPanel(panel === 'card' ? 'none' : 'card')}>
          Actualizar tarjeta
        </Button>
        <Button size="sm" variant="danger" onClick={() => setConfirming(true)}>
          Cancelar suscripción
        </Button>
      </div>

      {panel === 'change' && (
        <div className="rounded-xl border border-[#e2e8f0] p-4">
          <SubscribeForm
            organizationId={organizationId}
            planLabel={planLabel}
            options={options}
            startNote={changeStartNote}
            submitLabel="Cambiar de plan"
            mode="change"
          />
        </div>
      )}

      {panel === 'card' && (
        <div className="space-y-2 rounded-xl border border-[#e2e8f0] p-4 text-sm text-[#475569]">
          <p>
            La tarjeta se cambia en Mercado Pago (Cribal nunca ve sus datos): entrá a tu cuenta, andá a{' '}
            <span className="font-medium text-[#0c1e3c]">Suscripciones</span>, elegí Cribal y tocá{' '}
            <span className="font-medium text-[#0c1e3c]">Cambiar medio de pago</span>. El próximo cobro ya sale con la
            tarjeta nueva.
          </p>
          <a href={cardUpdateUrl} target="_blank" rel="noopener noreferrer" className="font-medium text-[#0e7490] hover:underline">
            Ir a mis suscripciones en Mercado Pago
          </a>
        </div>
      )}

      <ConfirmDialog
        open={confirming}
        title="¿Cancelar la suscripción?"
        confirmLabel="Sí, cancelar"
        cancelLabel="Volver"
        confirmVariant="danger"
        isPending={isPending}
        onConfirm={cancel}
        onCancel={() => setConfirming(false)}
      >
        <p className="text-sm text-[#475569]">
          Mercado Pago deja de cobrarte.{' '}
          {accessUntilLabel ? (
            <>
              Seguís teniendo acceso hasta el <span className="font-semibold text-[#0c1e3c]">{accessUntilLabel}</span>.
            </>
          ) : (
            'Tu acceso termina al fin del período pagado.'
          )}
        </p>
      </ConfirmDialog>

      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} duration={8000} />}
    </div>
  )
}
