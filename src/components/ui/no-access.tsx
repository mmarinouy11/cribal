import Link from 'next/link'
import { NO_ACCESS_MESSAGE } from '@/lib/authz/errors'

/** Shown instead of a page's data when the user has no access to the company. */
export function NoAccess() {
  return (
    <div className="mx-auto mt-16 max-w-md rounded-xl border border-[#e0f2fe] bg-white px-6 py-8 text-center">
      <i className="ti ti-lock text-2xl text-[#94a3b8]" aria-hidden />
      <p className="mt-3 text-sm font-medium text-[#0c1e3c]">{NO_ACCESS_MESSAGE}</p>
      <Link href="/tablero" className="mt-4 inline-block text-sm text-[#06b6d4] hover:underline">
        Volver al tablero
      </Link>
    </div>
  )
}
