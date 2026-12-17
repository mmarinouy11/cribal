'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { billingStatus } from '@/lib/actions/billing'

const INTERVAL_MS = 3000
const MAX_ATTEMPTS = 40 // two minutes

/**
 * Back from Mercado Pago (?mp=return): "Estamos confirmando tu suscripción…"
 * while the webhook lands; the page refreshes when the status changes.
 */
export function ReturnPoller({
  organizationId,
  initialStatus,
}: {
  organizationId: string
  /** The newest card subscription's status when the page rendered. */
  initialStatus: string | null
}) {
  const router = useRouter()
  const [state, setState] = useState<'waiting' | 'done' | 'slow'>(initialStatus === 'pending' || initialStatus === null ? 'waiting' : 'done')
  const attempts = useRef(0)

  useEffect(() => {
    if (state !== 'waiting') return
    const timer = setInterval(async () => {
      attempts.current += 1
      const result = await billingStatus(organizationId)
      const status = result.ok ? result.data.latestStatus : null
      if (status && status !== 'pending') {
        setState('done')
        clearInterval(timer)
        router.replace('/plan')
        router.refresh()
      } else if (attempts.current >= MAX_ATTEMPTS) {
        setState('slow')
        clearInterval(timer)
      }
    }, INTERVAL_MS)
    return () => clearInterval(timer)
  }, [state, organizationId, router])

  if (state === 'done') return null
  return (
    <div role="status" className="flex items-center gap-3 rounded-xl border border-[#bae6fd] bg-[#f0f9ff] px-4 py-3 text-sm text-[#0c1e3c]">
      {state === 'waiting' ? (
        <>
          <i className="ti ti-loader-2 animate-spin text-base" aria-hidden />
          <span className="font-medium">Estamos confirmando tu suscripción…</span>
        </>
      ) : (
        <>
          <i className="ti ti-clock text-base" aria-hidden />
          <span>
            Mercado Pago todavía no nos confirmó la suscripción. Puede demorar unos minutos: te avisamos por mail
            apenas llegue.
          </span>
        </>
      )}
    </div>
  )
}
