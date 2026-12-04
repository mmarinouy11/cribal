import NextAuth from 'next-auth'
import { NextResponse } from 'next/server'
import { authConfig } from '@/lib/auth.config'
import { getCanonicalHost } from '@/lib/site-url'
import { isPublicPath, leavesAdminView, legacyPlanRedirect } from '@/lib/middleware-paths'
import { ADMIN_VIEW_COOKIE } from '@/lib/authz/selection-cookies'

// Edge-safe auth instance: uses only authConfig (no Prisma/bcrypt), so the
// middleware can run in the Edge Runtime.
const { auth } = NextAuth(authConfig)

// Legacy Railway hosts that must 301 to the canonical domain. Keeping the old
// hosts reachable (instead of only the canonical one) means any stale link —
// a past email, a bookmark, an indexed page — lands on cribal.uy.
function isLegacyHost(host: string): boolean {
  return host.endsWith('.up.railway.app')
}

export default auth((req) => {
  const isLoggedIn = !!req.auth
  const { pathname } = req.nextUrl

  // Canonical-host redirect: send any request on a legacy Railway host to the
  // same path on the canonical host (from NEXT_PUBLIC_SITE_URL) with a 301.
  // Skip NextAuth callbacks (an in-flight OAuth/callback must not change host
  // mid-flow) and health checks, so uptime pingers and auth keep working.
  const canonicalHost = getCanonicalHost()
  const requestHost = req.headers.get('host') ?? req.nextUrl.host
  const skipCanonical =
    pathname.startsWith('/api/auth') ||
    pathname.startsWith('/api/health') ||
    pathname === '/healthz'
  if (
    canonicalHost &&
    requestHost &&
    isLegacyHost(requestHost) &&
    requestHost !== canonicalHost &&
    !skipCanonical
  ) {
    const target = req.nextUrl.clone()
    target.host = canonicalHost
    target.port = ''
    target.protocol = 'https:'
    return NextResponse.redirect(target, 301)
  }
  // Old /register?plan=socio-inicial links (plan removed) → plan=socio.
  const legacyPlan = legacyPlanRedirect(pathname, req.nextUrl.search)
  if (legacyPlan) return NextResponse.redirect(new URL(legacyPlan, req.url), 308)

  // Public pages, auth/reset flows and every static asset served from /public
  // (classified by isPublicPath) are reachable without a session. The canonical
  // 301 above still runs first, so a legacy-host asset request is redirected to
  // cribal.uy before this point rather than served from the old domain.
  const isAuthRoute = isPublicPath(pathname)

  // Let Bearer-token requests to /api/runs through so the route handler can
  // validate the CRON_SECRET itself (the middleware can't, and has no session
  // for cron callers). Without a Bearer header /api/runs still falls through to
  // the session check below, so session-based access is unchanged.
  const authHeader = req.headers.get('authorization')
  const isCronRun =
    pathname.startsWith('/api/runs') && authHeader?.startsWith('Bearer ') === true

  if (!isLoggedIn && !isAuthRoute && !isCronRun) {
    return NextResponse.redirect(new URL('/login', req.url))
  }

  // Opening /admin ends the read-only "ver como" view: drop the cookie from this
  // request (so the page already renders without it) and from the browser.
  if (leavesAdminView(pathname) && req.cookies.has(ADMIN_VIEW_COOKIE)) {
    req.cookies.delete(ADMIN_VIEW_COOKIE)
    const response = NextResponse.next({ request: { headers: req.headers } })
    response.cookies.delete(ADMIN_VIEW_COOKIE)
    return response
  }

  return NextResponse.next()
})

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
}
