import { arceFetch } from '../scraper/arce-http'
import { extractDocumentText, type DocumentText } from './document-text'

const ARCE_BASE = 'https://www.comprasestatales.gub.uy'
const USER_AGENT = 'Mozilla/5.0 (compatible; Cribal/1.0)'

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Fetch the pliego from ARCE and extract its text: PDF, Word (.docx; legacy .doc
 * best effort), OpenDocument, RTF, or a ZIP containing any of them — formats
 * are detected by content (a .docx is itself a ZIP), so a URL with a query
 * string still works. Best-effort: never throws; on failure `text` is null with
 * a reason ('legacy-doc' is shown in the pliego tab). Capped at 80k characters.
 * Waits 500ms before fetching to be gentle with ARCE.
 */
export async function extractPliego(pliegoUrl: string): Promise<DocumentText> {
  const url = pliegoUrl.startsWith('http')
    ? pliegoUrl
    : `${ARCE_BASE}${pliegoUrl.startsWith('/') ? '' : '/'}${pliegoUrl}`

  try {
    await delay(500)
    const response = await arceFetch(url, {
      headers: { 'User-Agent': USER_AGENT },
      cache: 'no-store',
    })
    if (!response.ok) {
      console.warn(`[CRIBAL][PLIEGO] ${url} respondió ${response.status}`)
      return { text: null, reason: 'unsupported' }
    }

    const buffer = Buffer.from(await response.arrayBuffer())
    const result = await extractDocumentText(buffer, url)
    if (result.text !== null) {
      console.log(`[CRIBAL][PLIEGO] Extraído (${result.format}): ${result.text.length} caracteres de ${url}`)
      return result
    }
    switch (result.reason) {
      case 'legacy-doc':
        console.warn(`[CRIBAL][PLIEGO] Word antiguo (.doc) sin texto legible: ${url}`)
        break
      case 'zip-empty':
        console.warn(`[CRIBAL][PLIEGO] ZIP sin documento legible adentro (PDF/Word/ODT/RTF): ${url}`)
        break
      case 'empty':
        console.warn(`[CRIBAL][PLIEGO] Documento sin texto: ${url}`)
        break
      default:
        console.warn(`[CRIBAL][PLIEGO] Formato no soportado para extracción: ${url}`)
    }
    return result
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.warn(`[CRIBAL][PLIEGO] Error extrayendo ${url}: ${message}`)
    return { text: null, reason: 'unsupported' }
  }
}

/** The pliego text, or null (see extractPliego for the reason). */
export async function extractPliegoText(pliegoUrl: string): Promise<string | null> {
  return (await extractPliego(pliegoUrl)).text
}
