import { arceFetch } from './arce-http'

const USER_AGENT = 'Mozilla/5.0 (compatible; Cribal/1.0)'

/** An ARCE page read: its HTML, or why it could not be read (network, HTTP status, timeout). */
export type ArceRead = { html: string; error: null } | { html: null; error: string }

/** Fetch an ARCE page as text with the required User-Agent, with the cause on failure. */
export async function fetchArceRead(url: string, options: { timeoutMs?: number } = {}): Promise<ArceRead> {
  const controller = options.timeoutMs ? new AbortController() : null
  const timer = controller ? setTimeout(() => controller.abort(), options.timeoutMs) : null
  try {
    const response = await arceFetch(url, {
      headers: { 'User-Agent': USER_AGENT },
      // Detail pages are dynamic; avoid Next.js data cache.
      cache: 'no-store',
      signal: controller?.signal,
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
    const reason = controller?.signal.aborted ? `Timeout tras ${Math.round((options.timeoutMs ?? 0) / 1000)}s` : message
    return { html: null, error: detail ? `${reason} (${detail})` : reason }
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** Fetch an ARCE page as text with the required User-Agent. Returns null on failure. */
export async function fetchArceHtml(url: string, options: { timeoutMs?: number } = {}): Promise<string | null> {
  return (await fetchArceRead(url, options)).html
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
