import { arceFetch } from './arce-http'

const USER_AGENT = 'Mozilla/5.0 (compatible; Cribal/1.0)'

/** An ARCE page read: its HTML, or why it could not be read (network, HTTP status, timeout). */
export type ArceRead = { html: string; error: null } | { html: null; error: string }

/** Fetch an ARCE page as text with the required User-Agent, with the cause on failure. */
export async function fetchArceRead(url: string): Promise<ArceRead> {
  try {
    const response = await arceFetch(url, {
      headers: { 'User-Agent': USER_AGENT },
      // Detail pages are dynamic; avoid Next.js data cache.
      cache: 'no-store',
    })
    if (!response.ok) {
      console.warn(`[CRIBAL][SCRAPER] ${url} respondió ${response.status}`)
      return { html: null, error: `HTTP ${response.status}` }
    }
    return { html: await response.text(), error: null }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.warn(`[CRIBAL][SCRAPER] Error obteniendo ${url}: ${message}`)
    const cause = (error as { cause?: { code?: unknown; message?: unknown } } | null)?.cause
    const detail = cause && typeof cause === 'object' ? [cause.code, cause.message].filter((x) => typeof x === 'string').join(': ') : ''
    return { html: null, error: detail ? `${message} (${detail})` : message }
  }
}

/** Fetch an ARCE page as text with the required User-Agent. Returns null on failure. */
export async function fetchArceHtml(url: string): Promise<string | null> {
  return (await fetchArceRead(url)).html
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
