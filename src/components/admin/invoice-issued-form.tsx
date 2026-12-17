'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Toast } from '@/components/ui/toast'
import { markInvoiceIssued } from '@/lib/actions/admin'

/** /admin "Facturas pendientes": the e-factura reference and "Marcar como emitida". */
export function InvoiceIssuedForm({ paymentId }: { paymentId: string }) {
  const router = useRouter()
  const [reference, setReference] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  function submit() {
    setError(null)
    startTransition(async () => {
      const result = await markInvoiceIssued(paymentId, reference)
      if (!result.ok) {
        setError(result.message)
        return
      }
      router.refresh()
    })
  }

  return (
    <div className="flex items-center gap-2">
      <input
        type="text"
        value={reference}
        onChange={(e) => setReference(e.target.value)}
        placeholder="Referencia (ej. A-1234)"
        aria-label="Referencia de la factura"
        maxLength={80}
        className="w-40 rounded-md border border-[#cbd5e1] px-2 py-1 text-sm"
      />
      <Button size="sm" onClick={submit} disabled={isPending || reference.trim() === ''}>
        {isPending ? 'Guardando…' : 'Marcar como emitida'}
      </Button>
      {error && <Toast message={error} type="error" onClose={() => setError(null)} duration={6000} />}
    </div>
  )
}
