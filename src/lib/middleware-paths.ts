// Pure, edge-safe path classification for the auth middleware. Kept free of any
// imports so it can run in the Edge Runtime and be unit-tested directly.

// Extensions of files served from /public. A request for one of these must never
// be redirected to /login, or static assets (logo, favicon, landing images,
// robots.txt, sitemap.xml, fonts, scripts) break for logged-out visitors — and
// e-mail clients, which never carry a session, could not load the logo.
const STATIC_ASSET_RE =
  /\.(png|jpe?g|gif|svg|webp|ico|txt|xml|webmanifest|css|js|woff2?)$/i

/**
 * A public static asset: any path with a known static file extension, or
 * anything under the /landing/ image folder.
 */
export function isStaticAsset(pathname: string): boolean {
  return STATIC_ASSET_RE.test(pathname) || pathname.startsWith('/landing/')
}

/**
 * Whether a path is reachable without a session (so the middleware must not
 * redirect it to /login): the marketing pages, the auth/registration/reset
 * flows, the public catalog API, and every public static asset.
 */
export function isPublicPath(pathname: string): boolean {
  if (isStaticAsset(pathname)) return true
  return (
    // Public landing + marketing pages (free, no session).
    pathname === '/' ||
    pathname === '/socios' ||
    pathname === '/empresas' ||
    pathname === '/precios' ||
    pathname === '/boletin-de-nichos' ||
    // Legal pages.
    pathname === '/privacidad' ||
    pathname === '/terminos' ||
    pathname.startsWith('/login') ||
    pathname.startsWith('/register') ||
    // Self-service password reset (request page + single-use token page).
    pathname.startsWith('/recuperar') ||
    // Public one-click email unsubscribe endpoint.
    pathname.startsWith('/baja') ||
    pathname.startsWith('/api/auth') ||
    // Public catalog search: used during registration, before a session exists.
    pathname.startsWith('/api/catalog') ||
    // PAG1: Mercado Pago notifications (authorized by their HMAC signature).
    pathname === '/api/billing/mp/webhook'
  )
}

/**
 * Old plan links (the free "socio-inicial" plan was removed): the target URL
 * for /register?plan=socio-inicial (other params kept), or null when no
 * redirect is needed.
 */
export function legacyPlanRedirect(pathname: string, search: string): string | null {
  if (pathname !== '/register') return null
  const params = new URLSearchParams(search)
  if (params.get('plan') !== 'socio-inicial') return null
  params.set('plan', 'socio')
  return `/register?${params.toString()}`
}

/** Opening the platform admin panel ends the read-only "ver como" view. */
export function leavesAdminView(pathname: string): boolean {
  return pathname === '/admin' || pathname.startsWith('/admin/')
}
