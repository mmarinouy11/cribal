'use client'

import { useState } from 'react'
import Link from 'next/link'
import { LogoMark } from '@/components/ui/logo'
import { buttonClass } from '@/components/ui/button-styles'
import { track } from '@/lib/track'
import { NAV, CTA_PRIMARY, CTA_LOGIN } from '@/content/landing/copy'

/** Event fired for the partner / company nav links. */
function navEvent(href: string): string | undefined {
  if (href === '/socios') return 'cta_partner_click'
  if (href === '/empresas') return 'cta_company_click'
  return undefined
}

export function LandingHeader() {
  const [open, setOpen] = useState(false)

  function onNavClick(href: string) {
    const event = navEvent(href)
    if (event) track(event, { location: 'header' })
    setOpen(false)
  }

  return (
    <header className="sticky top-0 z-20 border-b border-[#e0f2fe] bg-[#f0f9ff]/90 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3">
        <Link href="/" className="flex items-center gap-2.5" aria-label="Cribal — inicio">
          <LogoMark size={28} />
          <span className="text-[17px] font-semibold tracking-[-0.4px] text-[#0c1e3c]">cribal</span>
        </Link>

        {/* Desktop nav */}
        <nav className="hidden items-center gap-5 md:flex" aria-label="Principal">
          {NAV.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => onNavClick(item.href)}
              className="text-sm text-[#475569] hover:text-[#0c1e3c]"
            >
              {item.label}
            </Link>
          ))}
          <Link href={CTA_LOGIN.href} className="text-sm text-[#475569] hover:text-[#0c1e3c]">
            {CTA_LOGIN.label}
          </Link>
          <Link href={CTA_PRIMARY.href} className={buttonClass('primary', 'sm')}>
            {CTA_PRIMARY.label}
          </Link>
        </nav>

        {/* Mobile toggle */}
        <button
          type="button"
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#e0f2fe] text-[#0c1e3c] md:hidden"
          aria-expanded={open}
          aria-controls="landing-mobile-menu"
          aria-label={open ? 'Cerrar menú' : 'Abrir menú'}
          onClick={() => setOpen((v) => !v)}
        >
          <i className={open ? 'ti ti-x' : 'ti ti-menu-2'} aria-hidden />
        </button>
      </div>

      {open && (
        <nav
          id="landing-mobile-menu"
          className="border-t border-[#e0f2fe] bg-[#f0f9ff] px-4 py-3 md:hidden"
          aria-label="Principal (móvil)"
        >
          <div className="flex flex-col gap-1">
            {NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => onNavClick(item.href)}
                className="rounded-lg px-2 py-2 text-sm text-[#475569] hover:bg-white hover:text-[#0c1e3c]"
              >
                {item.label}
              </Link>
            ))}
            <Link
              href={CTA_LOGIN.href}
              onClick={() => setOpen(false)}
              className="rounded-lg px-2 py-2 text-sm text-[#475569] hover:bg-white hover:text-[#0c1e3c]"
            >
              {CTA_LOGIN.label}
            </Link>
            <Link
              href={CTA_PRIMARY.href}
              onClick={() => setOpen(false)}
              className={`${buttonClass('primary', 'sm')} mt-1`}
            >
              {CTA_PRIMARY.label}
            </Link>
          </div>
        </nav>
      )}
    </header>
  )
}
