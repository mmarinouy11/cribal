import type { OpportunityStatus, Prisma } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { scopedWhere, type CompanyScope } from '@/lib/authz/guards'
import { getBusinessDaysUntilClosing } from '@/lib/pipeline/urgency'
import { sendUrgencyAlert } from '@/lib/email/urgency-alert'
import { isClosingInPast } from '@/lib/dates'
import { parseClosingFromText } from '@/lib/pipeline/generic-text'
import { arceTenderId } from '@/lib/opportunities/closing-evidence'
import { delay } from './fetch-arce'
import { fetchCallViewDetail, getOrFetchDetailHtml, getOrFetchTenderDetail } from '@/lib/pipeline/global-ingestion'
import {
  adjudicationState,
  parseTenderDetail,
  parseAdjudicationDetail,
  extractBuyObject,
  type TenderItem,
} from './arce-parser'
import { learnCatalogFromTenders, type LearnedItem } from '@/lib/catalog/learn-from-tenders'

/**
 * Best-effort: teach the catalog any new article codes this tender uses. The
 * family is inferred from the tender's items that are already in the catalog
 * (they share a family), so unknown codes are learned under the right family.
 * Never throws — any failure is logged and enrichment continues.
 */
async function learnCatalogFromDetail(items: TenderItem[]): Promise<void> {
  try {
    const learned: LearnedItem[] = []
    for (const item of items) {
      const code = item.articleCode ? Number.parseInt(item.articleCode, 10) : Number.NaN
      if (Number.isInteger(code) && code > 0) learned.push({ code, name: item.name })
    }
    if (learned.length === 0) return

    // Infer the family from items already in the catalog.
    const known = await prisma.catalogArticle.findMany({
      where: { id: { in: learned.map((l) => l.code) } },
      select: { familyText: true },
    })
    const familyNumber = known
      .map((r) => r.familyText?.match(/^(\d+)/)?.[1])
      .map((n) => (n ? Number(n) : null))
      .find((n): n is number => n !== null) ?? null

    const { added } = await learnCatalogFromTenders(learned, familyNumber)
    if (added > 0) console.log(`[CRIBAL][ENRICH] Catálogo aprendió ${added} artículo(s) de una licitación`)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.warn(`[CRIBAL][ENRICH] learnCatalogFromTenders falló (ignorado): ${message}`)
  }
}

const ARCE_DETAIL_BASE = 'https://www.comprasestatales.gub.uy/consultas/detalle/id'

function detailUrl(externalId: string): string {
  return `${ARCE_DETAIL_BASE}/${externalId}`
}

/**
 * Resolve the closing date to store at enrichment, newest-source first: the detail
 * page, then the RSS text (title + description), then the previously stored value.
 * Never returns null when any source has a date, so a reduced post-close detail
 * page (dates dropped) does not wipe a known closing date.
 */
export function resolveClosingDate(
  detailClosing: Date | null,
  rssText: string,
  storedClosing: Date | null
): Date | null {
  return detailClosing ?? parseClosingFromText(rssText) ?? storedClosing
}

/**
 * The status an enriched opportunity moves to when its detail page shows a
 * resolution state (any procedure type): CERRADA, only while still untriaged
 * (NUEVA) — a user's decision is never overwritten. Null = leave it as is.
 */
export function statusForResolution(state: string | null, status: OpportunityStatus): 'CERRADA' | null {
  return state !== null && status === 'NUEVA' ? 'CERRADA' : null
}

export interface TenderClosingInfo {
  closingDate: Date | null
  isClosed: boolean // adjudicated, or the closing date is already in the past
  isAdjudicated: boolean // the detail page shows the tender was already awarded
}

/**
 * Fetch just the closing status of a tender from its ARCE detail page (via the
 * shared HTML cache, so it is downloaded once). Used by the first full run to
 * drop tenders that are already closed or awarded. An unreachable page is
 * treated as "unknown" (not closed) so we never drop a tender just because ARCE
 * did not answer.
 */
export async function fetchTenderClosing(tenderId: string): Promise<TenderClosingInfo> {
  const html = await getOrFetchDetailHtml(tenderId, detailUrl(tenderId))
  if (!html) return { closingDate: null, isClosed: false, isAdjudicated: false }
  if (adjudicationState(html)) return { closingDate: null, isClosed: true, isAdjudicated: true }
  const { closingDate } = parseTenderDetail(html)
  const isClosed = closingDate !== null && isClosingInPast(closingDate)
  return { closingDate, isClosed, isAdjudicated: false }
}

/** The call-view items of a tender (shared cache), or [] when ARCE did not answer. */
async function callViewItems(tenderId: string): Promise<TenderItem[]> {
  try {
    // Paced like the detail fetch; the delay only applies when ARCE is hit.
    const fetchPaced = async (id: string) => {
      await delay(500)
      return fetchCallViewDetail(id)
    }
    return (await getOrFetchTenderDetail(tenderId, fetchPaced)).tenderItems
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.warn(`[CRIBAL][ENRICH] Sin vista del llamado para ${tenderId} (se usan los ítems del detalle): ${message}`)
    return []
  }
}

/**
 * Fetch the ARCE detail page for an opportunity and store the structured data.
 * Best-effort: on any fetch/parse problem it logs a warning and leaves
 * `enrichedAt` null rather than throwing. Never call this in a way that blocks
 * the pipeline — it is meant to be fired and forgotten.
 */
export async function enrichOpportunity(
  scope: CompanyScope,
  opportunityId: string
): Promise<void> {
  // Scoped lookup: an id outside the verified company finds nothing.
  const opportunity = await prisma.opportunity.findFirst({
    where: scopedWhere(scope, { id: opportunityId }),
    select: {
      id: true,
      externalId: true,
      opportunityId: true,
      url: true,
      title: true,
      tenderType: true,
      description: true,
      closingDate: true,
      status: true,
    },
  })
  if (!opportunity) {
    console.warn(`[CRIBAL][ENRICH] Oportunidad ${opportunityId} no encontrada`)
    return
  }

  // Be respectful to ARCE servers.
  await delay(500)

  // The detail page is the same for every company, so it is fetched once per
  // tender per day through the shared cache (parsing below stays per-company).
  const html = await getOrFetchDetailHtml(opportunity.externalId, detailUrl(opportunity.externalId))
  if (!html) {
    console.warn(`[CRIBAL][ENRICH] Sin HTML para ${opportunity.title}; se omite enriquecimiento`)
    return
  }

  const data: Prisma.OpportunityUpdateInput = { enrichedAt: new Date() }

  // The buy-object one-liner (real object of the call) is on the detail page for
  // both tenders and adjudications. Keep the previous value if it's absent now.
  const buyObject = extractBuyObject(html)
  if (buyObject) data.objectDescription = buyObject

  try {
    const state = adjudicationState(html)
    if (state) {
      // The publication is already resolved (adjudicada, adjudicada
      // parcialmente, desierta, sin efecto, rechazada…) — store its resolution
      // data. Any resolution closes the call for EVERY procedure type: it is
      // market information, not a user decision, so mark it CERRADA (only when
      // still untriaged: NUEVA). CERRADA is not active, so it never reaches any
      // digest section.
      const adj = parseAdjudicationDetail(html)
      data.similarAdjudications = { ...adj, resolution: adj.resolution ?? state } as unknown as Prisma.InputJsonValue
      const closes = statusForResolution(state, opportunity.status) !== null
      if (closes) data.status = 'CERRADA'
      console.log(
        `[CRIBAL][ENRICH] Oportunidad enriquecida (adjudicación): ${opportunity.title} — ${adj.resolution ?? state}${closes ? ' — marcada como cerrada' : ''}`
      )
    } else {
      const detail = parseTenderDetail(html)
      // After a tender closes, ARCE's detail page drops the dates, so the detail
      // closing date can be null even though the tender had one. Fall back to the
      // closing date carried in the RSS text (title + description), and never
      // overwrite a previously stored closing date with null — otherwise an
      // already-closed tender would be saved with no closing date and treated as
      // open. For an already-closed tender this keeps the past closing date, so it
      // becomes expired/DESCARTADA through the existing path.
      //
      // The RSS text is the opportunity's own (title + description) plus the
      // full shared copy in global_tenders. That table is keyed by the BARE ARCE
      // id ("1372026"), never by opportunityId ("arce|1372026"). Onboarding rows
      // store the search page's buy object as description (no "Recepción de
      // ofertas hasta"), and pipeline rows cut the RSS text to 800 chars, so the
      // shared copy is often the only place the date survives.
      const globalRss = await prisma.globalTender.findUnique({
        where: { tenderId: arceTenderId(opportunity) },
        select: { title: true, rssContent: true },
      })
      const resolvedClosing = resolveClosingDate(
        detail.closingDate,
        [opportunity.title, opportunity.description ?? '', globalRss?.title ?? '', globalRss?.rssContent ?? ''].join(' '),
        opportunity.closingDate
      )
      if (resolvedClosing) data.closingDate = resolvedClosing
      data.openingDate = detail.openingDate
      data.prorrogasDate = detail.prorrogasDate
      data.clarificationsDate = detail.clarificationsDate
      data.contactEmail = detail.contactEmail
      data.contactPhone = detail.contactPhone
      data.contactName = detail.contactName
      data.pliegoUrl = detail.pliegoUrl
      data.isElectronic = detail.isElectronic
      // Items come from the call view (/mostrar-llamado/1), shared across
      // companies through global_tenders: its markup parses reliably (with
      // characteristics and currency), while some base detail pages produced
      // "Ítem Nº 1 DEMOLICION" / unit "DEMOLICION" (LA 9/2026). The base page
      // items are only a fallback when the call view is unavailable.
      const callItems = await callViewItems(opportunity.externalId)
      const items = callItems.length > 0 ? callItems : detail.items
      if (items.length > 0) {
        data.tenderItems = items as unknown as Prisma.InputJsonValue
        // Teach the catalog any new codes this tender uses (best-effort).
        await learnCatalogFromDetail(items)
      }
      if (detail.publicationDate) data.publicationDate = detail.publicationDate

      const closing = resolvedClosing
        ? `${resolvedClosing.toISOString()}${detail.closingDate ? '' : ' (del RSS)'}`
        : 'sin fecha'
      console.log(
        `[CRIBAL][ENRICH] Oportunidad enriquecida: ${opportunity.title} — cierre: ${closing}`
      )
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.warn(`[CRIBAL][ENRICH] Error parseando ${opportunity.title}: ${message}`)
  }

  try {
    await prisma.opportunity.update({ where: scopedWhere(scope, { id: opportunity.id }), data })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.warn(`[CRIBAL][ENRICH] Error guardando enriquecimiento de ${opportunity.title}: ${message}`)
    return
  }

  await maybeSendUrgencyAlert(scope, opportunity.id)
}

/**
 * If the (now enriched) opportunity is being worked (PROCESANDO / PENDIENTE
 * RESPUESTA) and closes within 3 business days, send an immediate urgency alert —
 * at most once per opportunity. Enrichment runs daily on worked opportunities, so
 * the urgencyAlertSentAt marker keeps this from re-sending on every enrichment.
 * Best-effort — never throws.
 */
async function maybeSendUrgencyAlert(scope: CompanyScope, opportunityId: string): Promise<void> {
  try {
    const opportunity = await prisma.opportunity.findFirst({
      where: scopedWhere(scope, { id: opportunityId }),
    })
    if (
      !opportunity ||
      (opportunity.status !== 'PROCESANDO' && opportunity.status !== 'PENDIENTE_RESPUESTA') ||
      !opportunity.closingDate ||
      opportunity.urgencyAlertSentAt !== null ||
      getBusinessDaysUntilClosing(opportunity.closingDate) > 3
    ) {
      return
    }

    const company = await prisma.companyConfig.findUnique({
      where: { id: scope.companyId },
    })
    if (company) {
      await sendUrgencyAlert(opportunity, company)
      await prisma.opportunity.update({
        where: scopedWhere(scope, { id: opportunity.id }),
        data: { urgencyAlertSentAt: new Date() },
      })
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.warn(`[CRIBAL][ENRICH] Error evaluando urgencia de ${opportunityId}: ${message}`)
  }
}

export type { TenderItem }
