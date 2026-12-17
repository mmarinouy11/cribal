'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { buttonClass } from '@/components/ui/button-styles'
import { Toast } from '@/components/ui/toast'
import { discardPendingCheckout } from '@/lib/actions/billing'

/** A checkout started on Mercado Pago and not confirmed yet: continue it or drop it. */
export function PendingCheckout({
  organizationId,
  billingSubscriptionId,
  checkoutUrl,
}: {
  organizationId: string
  billingSubscriptionId: string
  checkoutUrl: string | null
}) {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  function discard() {
    startTransition(async () => {
      const result = await discardPendingCheckout(organizationId, billingSubscriptionId)
      if (!result.ok) setError(result.message)
      router.refresh()
    })
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      {checkoutUrl && (
        <a href={checkoutUrl} className={buttonClass('primary', 'sm')}>
          Continuar en Mercado Pago
        </a>
      )}
      <Button variant="secondary" size="sm" onClick={discard} disabled={isPending}>
        {isPending ? 'Descartando…' : 'Descartar y empezar de nuevo'}
      </Button>
      {error && <Toast message={error} type="error" onClose={() => setError(null)} duration={6000} />}
    </div>
  )
}
