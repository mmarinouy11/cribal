// Sidebar navigation and company-selector content, as pure functions so both
// modes are unit-tested. While a platform admin is in the read-only "ver como"
// view the sidebar looks exactly like the viewed company's own user sees it: no
// platform-only items (Admin) and no cross-company selector. The banner's
// "Salir" is the way back to /admin.

export interface NavItem {
  href: string
  label: string
  /** Tabler icon class suffix. */
  icon: string
}

export const COMPANY_NAV_ITEMS: readonly NavItem[] = [
  { href: '/tablero', label: 'Tablero', icon: 'ti-layout-dashboard' },
  { href: '/oportunidades', label: 'Oportunidades', icon: 'ti-target' },
  { href: '/nichos', label: 'Nichos', icon: 'ti-bulb' },
  { href: '/ejecuciones', label: 'Ejecuciones', icon: 'ti-player-play' },
  { href: '/perfil', label: 'Mi empresa', icon: 'ti-building' },
  { href: '/configuracion', label: 'Configuración del sistema', icon: 'ti-settings' },
]

/** Organization OWNER/ADMIN (MANAGE_ORG) only. */
export const ORG_NAV_ITEM: NavItem = { href: '/organizacion', label: 'Mi organización', icon: 'ti-users-group' }

/** PAG1: organization OWNER/ADMIN, only with BILLING_ENABLED. */
export const PLAN_NAV_ITEM: NavItem = { href: '/plan', label: 'Plan y facturación', icon: 'ti-credit-card' }

/** Platform staff only. */
export const PLATFORM_NAV_ITEMS: readonly NavItem[] = [
  { href: '/admin', label: 'Admin', icon: 'ti-shield' },
]

export interface SidebarMode {
  isPlatformAdmin: boolean
  /** OWNER/ADMIN of the active company's organization. */
  canManageOrg?: boolean
  /** The read-only "ver como" view is active. */
  adminView: boolean
  /** BILLING_ENABLED: card subscriptions are on. */
  billingEnabled?: boolean
}

export function sidebarNavItems({
  isPlatformAdmin,
  canManageOrg = false,
  adminView,
  billingEnabled = false,
}: SidebarMode): NavItem[] {
  // The admin "ver como" view shows exactly the company user's sidebar (a
  // company user, not its org admin: canManageOrg is false there).
  if (adminView) return [...COMPANY_NAV_ITEMS]
  return [
    ...COMPANY_NAV_ITEMS,
    ...(canManageOrg ? [ORG_NAV_ITEM] : []),
    ...(canManageOrg && billingEnabled ? [PLAN_NAV_ITEM] : []),
    ...(isPlatformAdmin ? PLATFORM_NAV_ITEMS : []),
  ]
}

export interface SelectorChoice {
  id: string
  name: string
}

/**
 * Companies offered in the sidebar selector. In the admin view: only the viewed
 * company (so no selector is shown, like for its own single-company user).
 */
export function selectorCompanies(
  mode: SidebarMode,
  active: SelectorChoice | null,
  own: SelectorChoice[],
  all: SelectorChoice[]
): { companies: SelectorChoice[]; allCompanies: SelectorChoice[] } {
  if (mode.adminView) return { companies: active ? [active] : [], allCompanies: [] }
  return { companies: own, allCompanies: mode.isPlatformAdmin ? all : [] }
}

export interface SidebarOrganization {
  name: string
  kind: 'EMPRESA' | 'SOCIO' | 'RED'
  /** OWNER/ADMIN of it. */
  canManage: boolean
}

export interface SidebarOrgView {
  /** Organization name shown above the company selector (SOCIO/RED only). */
  heading: string | null
  /** "＋ Agregar cliente" link at the bottom of the selector, or null. */
  addClientHref: string | null
}

/**
 * Organization bits of the sidebar. A single-company EMPRESA user sees exactly
 * what they saw before (no heading, no add link); nothing in the admin view.
 */
export function sidebarOrgView(org: SidebarOrganization | null, adminView: boolean): SidebarOrgView {
  if (!org || adminView || org.kind === 'EMPRESA') return { heading: null, addClientHref: null }
  return { heading: org.name, addClientHref: org.canManage ? '/organizacion/agregar' : null }
}
