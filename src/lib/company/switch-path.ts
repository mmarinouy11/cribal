// Where to land after switching the active company. Detail pages belong to one
// company, so they go back to their list; any other page simply reloads.

const DETAIL_PAGE = /^\/(oportunidades|nichos|ejecuciones)\/[^/]+/

/** The list to go to from `pathname`, or null to stay (and refresh). */
export function pathAfterSwitch(pathname: string): string | null {
  const match = DETAIL_PAGE.exec(pathname)
  return match ? `/${match[1]}` : null
}

/**
 * Where to land after entering the admin "ver como" view: like a company
 * switch, except that /admin itself ends the view, so it goes to /tablero.
 */
export function pathAfterAdminView(pathname: string): string | null {
  if (pathname === '/admin' || pathname.startsWith('/admin/')) return '/tablero'
  return pathAfterSwitch(pathname)
}
