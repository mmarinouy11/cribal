'use client'

import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { exitAdminView } from '@/lib/actions/company-selection'

/** Fixed banner while a platform admin views a company read-only. */
export function AdminViewBanner({ companyName }: { companyName: string }) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()

  function exit() {
    startTransition(async () => {
      try {
        await exitAdminView()
      } finally {
        router.push('/admin')
        router.refresh()
      }
    })
  }

  return (
    <div
      role="status"
      className="fixed left-60 right-0 top-0 z-40 flex h-10 items-center justify-center gap-2 whitespace-nowrap border-b border-amber-300 bg-amber-100 px-4 text-[13px] text-amber-900"
    >
      <i className="ti ti-eye" aria-hidden />
      <span>
        Viendo como admin: <strong className="font-semibold">{companyName}</strong> · solo lectura ·
      </span>
      <button
        type="button"
        onClick={exit}
        disabled={isPending}
        aria-label="Salir de la vista de admin"
        className="font-semibold underline underline-offset-2 hover:text-amber-950 disabled:opacity-60"
      >
        Salir
      </button>
    </div>
  )
}
