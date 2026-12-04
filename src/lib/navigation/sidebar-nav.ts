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

/** Platform staff only. */
export const PLATFORM_NAV_ITEMS: readonly NavItem[] = [
  { href: '/admin', label: 'Admin', icon: 'ti-shield' },
]

export interface SidebarMode {
  isPlatformAdmin: boolean
  /** The read-only "ver como" view is active. */
  adminView: boolean
}

export function sidebarNavItems({ isPlatformAdmin, adminView }: SidebarMode): NavItem[] {
  return isPlatformAdmin && !adminView
    ? [...COMPANY_NAV_ITEMS, ...PLATFORM_NAV_ITEMS]
    : [...COMPANY_NAV_ITEMS]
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
