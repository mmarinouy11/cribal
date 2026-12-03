// The single source of the public site origin for every absolute URL (emails,
// canonical/sitemap/robots/JSON-LD, proposals, API responses). Reads
// NEXT_PUBLIC_SITE_URL, which is REQUIRED in production and must equal
// NEXTAUTH_URL. In development it falls back to http://localhost:3000. Never
// hardcode the Railway domain anywhere — the canonical host is this value.

const DEV_FALLBACK = 'http://localhost:3000'

let warnedMissing = false

/** The public site origin, without a trailing slash. */
export function getSiteUrl(): string {
  const raw = process.env.NEXT_PUBLIC_SITE_URL?.trim()
  if (raw) return raw.replace(/\/+$/, '')
  if (process.env.NODE_ENV === 'production' && !warnedMissing) {
    warnedMissing = true
    console.warn(
      '[CRIBAL] NEXT_PUBLIC_SITE_URL no está definido en producción — usando el fallback de desarrollo.'
    )
  }
  return DEV_FALLBACK
}

/** The canonical host (no scheme), used to redirect off the Railway domain. */
export function getCanonicalHost(): string {
  try {
    return new URL(getSiteUrl()).host
  } catch {
    return ''
  }
}
