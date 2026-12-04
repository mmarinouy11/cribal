'use client'

import { useEffect } from 'react'

// Error boundary for the dashboard: an unexpected server or render error shows a
// Spanish message instead of Next's generic English one. Access errors never
// get here (pages render <NoAccess/>, actions return a typed result). The
// digest lets support find the matching server log line.

export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error(error)
  }, [error])

  return (
    <div className="mx-auto mt-16 max-w-md rounded-xl border border-[#e0f2fe] bg-white px-6 py-8 text-center">
      <i className="ti ti-alert-triangle text-2xl text-[#d97706]" aria-hidden />
      <p className="mt-3 text-sm font-medium text-[#0c1e3c]">Algo salió mal. Probá de nuevo.</p>
      <button
        type="button"
        onClick={reset}
        className="mt-4 rounded-lg bg-[#0c1e3c] px-4 py-2 text-sm font-medium text-white hover:opacity-90"
      >
        Reintentar
      </button>
      {error.digest && (
        <p className="mt-4 text-[11px] text-[#94a3b8]">
          Código para soporte: <span className="font-mono">{error.digest}</span>
        </p>
      )}
    </div>
  )
}
