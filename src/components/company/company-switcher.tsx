'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { selectCompany } from '@/lib/actions/company-selection'
import { cn } from '@/lib/cn'
import { pathAfterSwitch } from '@/lib/company/switch-path'

export interface CompanyChoice {
  id: string
  name: string
}

interface CompanySwitcherProps {
  /** Companies the user can access (already verified on the server). */
  companies: CompanyChoice[]
  activeId: string | null
  activeName: string
}

/**
 * Active-company selector at the top of the sidebar. With a single accessible
 * company it is just the company name (no selector).
 */
export function CompanySwitcher({ companies, activeId, activeName }: CompanySwitcherProps) {
  const router = useRouter()
  const pathname = usePathname()
  const [open, setOpen] = useState(false)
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

  if (companies.length <= 1) {
    return (
      <div className="truncate px-4 pt-1 text-[11px] tracking-[0.2px] text-[#4b8fa8]">{activeName}</div>
    )
  }

  function choose(id: string) {
    setOpen(false)
    if (id === activeId) return
    setError(null)
    startTransition(async () => {
      try {
        await selectCompany(id)
        const target = pathAfterSwitch(pathname)
        if (target) router.push(target)
        router.refresh()
      } catch {
        setError('No se pudo cambiar de empresa.')
      }
    })
  }

  return (
    <div ref={rootRef} className="relative px-3 pt-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={isPending}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 rounded-md border border-[#1e3a5f] bg-[#0f2547] px-2.5 py-1.5 text-left text-[12px] text-[#cbd5e1] hover:border-[#06b6d4] disabled:opacity-60"
      >
        <span className="truncate">{activeName}</span>
        <i className={cn('ti text-sm text-[#4b8fa8]', isPending ? 'ti-loader-2 animate-spin' : 'ti-selector')} aria-hidden />
      </button>
      {error && <p className="mt-1 text-[11px] text-[#fca5a5]">{error}</p>}
      {open && (
        <ul
          role="listbox"
          aria-label="Empresas"
          className="absolute left-3 right-3 z-30 mt-1 max-h-72 overflow-y-auto rounded-md border border-[#1e3a5f] bg-[#0f2547] py-1 shadow-lg"
        >
          {companies.map((c) => (
            <li key={c.id} role="option" aria-selected={c.id === activeId}>
              <button
                type="button"
                onClick={() => choose(c.id)}
                className={cn(
                  'flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] hover:bg-[#162d52]',
                  c.id === activeId ? 'text-[#06b6d4]' : 'text-[#cbd5e1]'
                )}
              >
                <i className={cn('ti ti-check text-xs', c.id === activeId ? '' : 'invisible')} aria-hidden />
                <span className="truncate">{c.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
