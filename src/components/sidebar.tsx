'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { signOut } from 'next-auth/react'
import { LogoMark } from '@/components/ui/logo'
import { CompanySwitcher, type CompanyChoice } from '@/components/company/company-switcher'
import { cn } from '@/lib/cn'
import {
  selectorCompanies,
  sidebarNavItems,
  sidebarOrgView,
  type SidebarOrganization,
} from '@/lib/navigation/sidebar-nav'

interface SidebarProps {
  /** Verified active company (null when the user can access none). */
  activeCompany: CompanyChoice | null
  /** Every company the user can access; the selector shows when there are 2+. */
  companies: CompanyChoice[]
  /** Platform admin only: every company, for the read-only "ver como" list. */
  allCompanies: CompanyChoice[]
  /** True while a platform admin views a company read-only. */
  adminView: boolean
  userName: string
  userEmail: string
  isAdmin: boolean
  /** The active company's organization (null without membership / admin view). */
  organization: SidebarOrganization | null
  /** BILLING_ENABLED: show "Plan y facturación" to the organization's managers. */
  billingEnabled?: boolean
}

function isActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`)
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

export function Sidebar({
  activeCompany,
  companies,
  allCompanies,
  adminView,
  userName,
  userEmail,
  isAdmin,
  organization,
  billingEnabled = false,
}: SidebarProps) {
  const canManageOrg = organization?.canManage ?? false
  const orgView = sidebarOrgView(organization, adminView)
  const pathname = usePathname()
  // In the "ver como" view: exactly what the company's own user sees.
  const mode = { isPlatformAdmin: isAdmin, canManageOrg, adminView, billingEnabled }
  const navItems = sidebarNavItems(mode)
  const selector = selectorCompanies(mode, activeCompany, companies, allCompanies)

  return (
    <aside className="fixed left-0 top-0 flex h-screen w-60 flex-col border-r border-[#1e3a5f] bg-[#0c1e3c]">
      {/* Brand */}
      <div className="flex items-center gap-2.5 px-4 pt-5">
        <LogoMark size={32} />
        <span
          className="text-[17px] font-semibold tracking-[-0.4px] text-[#f0f9ff]"
        >
          cribal
        </span>
      </div>
      <CompanySwitcher
        companies={selector.companies}
        activeId={activeCompany?.id ?? null}
        activeName={activeCompany?.name ?? 'Sin empresa'}
        allCompanies={selector.allCompanies}
        orgName={orgView.heading}
        addClientHref={orgView.addClientHref}
        adminView={adminView}
      />

      <div className="my-2 border-t border-[#1e3a5f]" />

      {/* Navigation */}
      <nav className="flex-1 space-y-0.5 px-3 py-4">
        {navItems.map((item) => {
          const active = isActive(pathname, item.href)
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                'flex items-center gap-2 rounded-md px-3 py-2 text-[13px] transition-colors',
                active
                  ? 'border-l-[3px] border-[#06b6d4] bg-[#162d52] pl-[9px] text-[#06b6d4]'
                  : 'text-[#64748b] hover:bg-[#162d52] hover:text-[#cbd5e1]'
              )}
            >
              <i className={cn('ti', item.icon, 'text-base')} aria-hidden />
              {item.label}
            </Link>
          )
        })}
      </nav>

      {/* User section */}
      <div className="bg-[#08152a] px-4 py-3">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#162d52] text-xs font-semibold text-[#06b6d4]">
            {initials(userName)}
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] text-[#e2e8f0]">{userName}</div>
            <div className="truncate text-[11px] text-[#64748b]">{userEmail}</div>
          </div>
        </div>
        <div className="mt-1.5 text-right">
          <button
            onClick={() => signOut({ callbackUrl: '/login' })}
            className="text-[11px] text-[#64748b] transition-colors hover:text-[#06b6d4]"
          >
            Salir
          </button>
        </div>
      </div>
    </aside>
  )
}
