'use client'

import { useEffect, useMemo, useRef, useState, useTransition } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { enterAdminView, selectCompany } from '@/lib/actions/company-selection'
import { cn } from '@/lib/cn'
import type { ActionResult } from '@/lib/authz/action-result'
import { pathAfterAdminView, pathAfterSwitch } from '@/lib/company/switch-path'
import { ALL_COMPANIES_ID, ALL_COMPANIES_LABEL } from '@/lib/company/all-companies'

export interface CompanyChoice {
  id: string
  name: string
}

interface CompanySwitcherProps {
  /** Companies the user can access (already verified on the server). */
  companies: CompanyChoice[]
  activeId: string | null
  activeName: string
  /** Platform admin only: every company, opened read-only ("ver como"). */
  allCompanies: CompanyChoice[]
  /** The active company is a read-only admin view. */
  adminView: boolean
  /** Organization name shown above the selector (SOCIO/RED). */
  orgName?: string | null
  /** "＋ Agregar cliente" link at the bottom of the list (org OWNER/ADMIN). */
  addClientHref?: string | null
}

function normalize(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

/**
 * Active-company selector at the top of the sidebar. With a single accessible
 * company (and no admin list) it is just the company name.
 */
export function CompanySwitcher({
  companies,
  activeId,
  activeName,
  allCompanies,
  adminView,
  orgName = null,
  addClientHref = null,
}: CompanySwitcherProps) {
  const router = useRouter()
  const pathname = usePathname()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    function onClick(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false)
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const filtered = useMemo(() => {
    const q = normalize(query.trim())
    return q ? allCompanies.filter((c) => normalize(c.name).includes(q)) : allCompanies
  }, [allCompanies, query])

  const orgHeading = orgName ? (
    <div className="truncate px-4 pt-2 text-[10px] font-semibold uppercase tracking-[0.4px] text-[#94a3b8]">
      {orgName}
    </div>
  ) : null

  if (companies.length <= 1 && allCompanies.length === 0 && !addClientHref) {
    return (
      <>
        {orgHeading}
        <div className="truncate px-4 pt-1 text-[11px] tracking-[0.2px] text-[#4b8fa8]">{activeName}</div>
      </>
    )
  }

  function switchTo(action: () => Promise<ActionResult>, landing: (path: string) => string | null) {
    setOpen(false)
    setQuery('')
    setError(null)
    startTransition(async () => {
      try {
        const result = await action()
        if (!result.ok) {
          setError(result.message)
          return
        }
        const target = landing(pathname)
        if (target) router.push(target)
        router.refresh()
      } catch {
        setError('No se pudo cambiar de empresa.')
      }
    })
  }

  function chooseOwn(id: string) {
    if (id === activeId && !adminView) {
      setOpen(false)
      return
    }
    switchTo(() => selectCompany(id), pathAfterSwitch)
  }

  function chooseAdminView(id: string) {
    if (id === activeId && adminView) {
      setOpen(false)
      return
    }
    switchTo(() => enterAdminView(id), pathAfterAdminView)
  }

  const itemClass = (selected: boolean) =>
    cn(
      'flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] hover:bg-[#162d52]',
      selected ? 'text-[#06b6d4]' : 'text-[#cbd5e1]'
    )

  return (
    <>
    {orgHeading}
    <div ref={rootRef} className="relative px-3 pt-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={isPending}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={cn(
          'flex w-full items-center justify-between gap-2 rounded-md border bg-[#0f2547] px-2.5 py-1.5 text-left text-[12px] text-[#cbd5e1] hover:border-[#06b6d4] disabled:opacity-60',
          adminView ? 'border-amber-400' : 'border-[#1e3a5f]'
        )}
      >
        <span className="min-w-0 truncate">
          {activeName}
          {adminView && <span className="ml-1 text-[10px] text-amber-300">(solo lectura)</span>}
        </span>
        <i
          className={cn('ti text-sm text-[#4b8fa8]', isPending ? 'ti-loader-2 animate-spin' : 'ti-selector')}
          aria-hidden
        />
      </button>
      {error && <p className="mt-1 text-[11px] text-[#fca5a5]">{error}</p>}
      {open && (
        <div className="absolute left-3 right-3 z-30 mt-1 rounded-md border border-[#1e3a5f] bg-[#0f2547] py-1 shadow-lg">
          {companies.length > 0 && (
            <>
              <div className="px-3 pb-1 pt-1.5 text-[10px] uppercase tracking-wide text-[#4b8fa8]">
                Tus empresas
              </div>
              <ul role="listbox" aria-label="Tus empresas" className="max-h-48 overflow-y-auto">
                {(companies.length >= 2 ? [{ id: ALL_COMPANIES_ID, name: ALL_COMPANIES_LABEL }, ...companies] : companies).map((c) => {
                  const selected = c.id === activeId && !adminView
                  return (
                    <li key={c.id} role="option" aria-selected={selected}>
                      <button type="button" onClick={() => chooseOwn(c.id)} className={itemClass(selected)}>
                        <i className={cn('ti ti-check text-xs', selected ? '' : 'invisible')} aria-hidden />
                        <span className="truncate">{c.name}</span>
                      </button>
                    </li>
                  )
                })}
              </ul>
              {addClientHref && (
                <Link
                  href={addClientHref}
                  onClick={() => setOpen(false)}
                  className="mt-1 flex items-center gap-2 border-t border-[#1e3a5f] px-3 pb-1 pt-2 text-[12px] font-medium text-[#06b6d4] hover:bg-[#162d52]"
                >
                  ＋ Agregar cliente
                </Link>
              )}
            </>
          )}
          {allCompanies.length > 0 && (
            <>
              <div className="mt-1 border-t border-[#1e3a5f] px-3 pb-1 pt-2 text-[10px] uppercase tracking-wide text-amber-300">
                Ver como admin (solo lectura)
              </div>
              <div className="px-3 pb-1">
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Buscar empresa…"
                  aria-label="Buscar empresa"
                  className="w-full rounded border border-[#1e3a5f] bg-[#0c1e3c] px-2 py-1 text-[12px] text-[#e2e8f0] placeholder:text-[#4b8fa8] focus:border-[#06b6d4] focus:outline-none"
                />
              </div>
              <ul role="listbox" aria-label="Todas las empresas" className="max-h-56 overflow-y-auto">
                {filtered.length === 0 ? (
                  <li className="px-3 py-1.5 text-[12px] text-[#64748b]">Sin resultados</li>
                ) : (
                  filtered.map((c) => {
                    const selected = c.id === activeId && adminView
                    return (
                      <li key={c.id} role="option" aria-selected={selected}>
                        <button type="button" onClick={() => chooseAdminView(c.id)} className={itemClass(selected)}>
                          <i className={cn('ti text-xs', selected ? 'ti-check' : 'ti-eye text-[#4b8fa8]')} aria-hidden />
                          <span className="truncate">{c.name}</span>
                        </button>
                      </li>
                    )
                  })
                )}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
    </>
  )
}
