'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Toast, type ToastType } from '@/components/ui/toast'
import { useCanManage } from '@/components/company/read-only-context'
import { cn } from '@/lib/cn'
import { triggerEnrichment } from '@/lib/actions/enrichment'

export function EnrichButton({ opportunityId }: { opportunityId: string }) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [toast, setToast] = useState<{ message: string; type: ToastType } | null>(null)
  const canManage = useCanManage()

  function handleClick() {
    startTransition(async () => {
      try {
        const result = await triggerEnrichment(opportunityId)
        if (!result.ok) {
          setToast({ message: result.message, type: 'error' })
          return
        }
        setToast({ message: 'Datos actualizados desde ARCE', type: 'success' })
        router.refresh()
      } catch {
        setToast({ message: 'No se pudieron actualizar los datos', type: 'error' })
      }
    })
  }

  if (!canManage) return null

  return (
    <>
      <Button variant="secondary" size="sm" onClick={handleClick} disabled={isPending}>
        <i className={cn('ti ti-refresh', isPending && 'animate-spin')} aria-hidden />
        {isPending ? 'Actualizando…' : 'Actualizar datos ARCE'}
      </Button>
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </>
  )
}
