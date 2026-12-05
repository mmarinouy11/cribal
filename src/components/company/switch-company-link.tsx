'use client'

import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { selectCompany } from '@/lib/actions/company-selection'

/** A company name that makes it the active company and opens its tablero. */
export function SwitchCompanyLink({ companyId, name }: { companyId: string; name: string }) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  return (
    <button
      type="button"
      disabled={isPending}
      onClick={() =>
        startTransition(async () => {
          const result = await selectCompany(companyId)
          if (result.ok) {
            router.push('/tablero')
            router.refresh()
          }
        })
      }
      className="max-w-[240px] truncate text-left font-medium text-[#0c1e3c] hover:text-[#0e7490] hover:underline disabled:opacity-60"
      title={`Ver ${name}`}
    >
      {name}
    </button>
  )
}
