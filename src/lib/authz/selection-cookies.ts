// Names and options of the company-selection cookies (M3). The values are
// UNTRUSTED input: every request re-verifies them in getActiveCompany
// (request-context.ts) against the database before anything is shown.

/** The company picked in the sidebar selector. */
export const ACTIVE_COMPANY_COOKIE = 'cribal_company'

/** Platform-admin read-only "ver como" company. */
export const ADMIN_VIEW_COOKIE = 'cribal_admin_view'

const YEAR_SECONDS = 365 * 24 * 60 * 60
const ADMIN_VIEW_SECONDS = 8 * 60 * 60

interface CookieOptions {
  httpOnly: true
  sameSite: 'lax'
  secure: boolean
  path: '/'
  maxAge: number
}

function options(maxAge: number): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge,
  }
}

export const ACTIVE_COMPANY_COOKIE_OPTIONS = options(YEAR_SECONDS)
/** Admin view expires on its own after a working day. */
export const ADMIN_VIEW_COOKIE_OPTIONS = options(ADMIN_VIEW_SECONDS)
