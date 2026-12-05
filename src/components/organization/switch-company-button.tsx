'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { selectCompany } from '@/lib/actions/company-selection'
import { Button } from '@/components/ui/button'
import { Toast } from '@/components/ui/toast'

/** Make the company active and open its tablero. */
export function SwitchCompanyButton({ companyId, active }: { companyId: string; active: boolean }) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)

  // A status tag, not a link: this is already the active company.
  if (active) {
    return (
      <span className="inline-flex items-center rounded-full bg-[#f1f5f9] px-2 py-0.5 text-[11px] font-medium text-[#64748b]">
        Empresa actual
      </span>
    )
  }

  function open() {
    startTransition(async () => {
      try {
        const result = await selectCompany(companyId)
        if (!result.ok) {
          setError(result.message)
          return
        }
        router.push('/tablero')
        router.refresh()
      } catch {
        setError('No se pudo cambiar de empresa.')
      }
    })
  }

  return (
    <>
      <Button variant="secondary" size="xs" onClick={open} disabled={isPending}>
        Ver
      </Button>
      {error && <Toast message={error} type="error" onClose={() => setError(null)} />}
    </>
  )
}
