'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'

// PERFIL2: the active company has no (valid) RUT or razón social. Closing it
// hides it for this browser session only (sessionStorage), per company.

export const FISCAL_IDS_BANNER_TEXT =
  'Falta el RUT o la razón social de tu empresa. Sin estos datos no podemos detectar cuándo ofertaste ni traer tus resultados automáticamente.'

const storageKey = (companyId: string) => `cribal.fiscalIdsBanner.closed.${companyId}`

export function FiscalIdsBanner({ companyId, href = '/perfil?tab=propuestas' }: { companyId: string; href?: string }) {
  // Hidden until mounted, so a closed banner never flashes.
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    setVisible(window.sessionStorage.getItem(storageKey(companyId)) !== '1')
  }, [companyId])
  if (!visible) return null

  return (
    <div role="status" className="flex items-start gap-3 rounded-xl border border-[#fde68a] bg-[#fffbeb] p-4">
      <i className="ti ti-alert-triangle mt-0.5 text-lg text-[#d97706]" aria-hidden />
      <div className="flex-1">
        <p className="text-sm font-medium text-[#92400e]">{FISCAL_IDS_BANNER_TEXT}</p>
        <Link
          href={href}
          className="mt-2 inline-flex rounded-md bg-[#0c1e3c] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#13294f]"
        >
          Completar ahora
        </Link>
      </div>
      <button
        type="button"
        aria-label="Cerrar aviso"
        onClick={() => {
          window.sessionStorage.setItem(storageKey(companyId), '1')
          setVisible(false)
        }}
        className="text-[#92400e] hover:text-[#78350f]"
      >
        <i className="ti ti-x" aria-hidden />
      </button>
    </div>
  )
}
