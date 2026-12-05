'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { selectCompany } from '@/lib/actions/company-selection'

export interface PickerCompany {
  id: string
  name: string
}

/**
 * Shown by pages that only make sense for one company (Configuración, Mi
 * empresa…) while "Todas mis empresas" is active: pick one, the page reloads
 * with it. No data is mixed or shown before picking.
 */
export function SingleCompanyPicker({ companies, hint }: { companies: PickerCompany[]; hint: string }) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)

  function pick(id: string) {
    setError(null)
    startTransition(async () => {
      try {
        const result = await selectCompany(id)
        if (!result.ok) {
          setError(result.message)
          return
        }
        router.refresh()
      } catch {
        setError('No se pudo cambiar de empresa.')
      }
    })
  }

  return (
    <div className="mx-auto mt-10 max-w-md rounded-xl border border-[#e0f2fe] bg-white px-6 py-7">
      <h1 className="text-lg font-semibold text-[#0c1e3c]">Elegí una empresa</h1>
      <p className="mt-1 text-sm text-[#64748b]">{hint}</p>
      <ul className="mt-4 divide-y divide-[#e0f2fe] rounded-lg border border-[#e0f2fe]">
        {companies.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              disabled={isPending}
              onClick={() => pick(c.id)}
              className="flex w-full items-center justify-between px-4 py-2.5 text-left text-sm text-[#0c1e3c] hover:bg-[#f0f9ff] disabled:opacity-60"
            >
              <span className="truncate">{c.name}</span>
              <i className="ti ti-chevron-right text-[#94a3b8]" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      {error && <p className="mt-3 text-sm text-[#dc2626]">{error}</p>}
    </div>
  )
}
