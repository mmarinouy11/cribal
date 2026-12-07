import { Resend } from 'resend'
import { UNKNOWN_CLOSING_LABEL } from '@/lib/opportunities/closing-evidence'
import { OpportunityStatus, type CompanyConfig, type NicheCategory, type Opportunity } from '@prisma/client'
import type { NormalizedTender } from '../pipeline/normalizer'
import { prisma } from '../db/prisma'
import { getUrgentOpportunities, getBusinessDaysUntilClosing } from '../pipeline/urgency'
import { NICHE_CATEGORY_LABELS } from '../niches/labels'
import { categoryLabel } from '../categories'
import { montevideoToday, addCivilDays, isClosingInPast, formatClosingDateTime } from '../dates'
import { isOpportunityActive } from '../opportunities/active'
import { opportunityPedido, type PedidoFields } from '../opportunities/opportunity-labels'
import { loadPedidoItemNames } from '../opportunities/pedido-items'
import { closingCountdownLabel } from '@/lib/urgency-utils'

// Statuses whose closing deserves a reminder: the user is actively working the
// opportunity but has not bid yet. OFERTADA is excluded (already bid) and NUEVA is
// excluded (not being worked).
const REMINDER_STATUSES: OpportunityStatus[] = [
  OpportunityStatus.PROCESANDO,
  OpportunityStatus.PENDIENTE_RESPUESTA,
]
import { formatRelativeTime } from '../format'
import { getSiteUrl } from '@/lib/site-url'
import { getEmailFrom, getEmailReplyTo } from './sender'
import { unsubscribeHeaders, unsubscribeUrl, type UnsubscribeTarget } from './unsubscribe'
import {
  emailShell,
  escapeHtml,
  longDate,
  renderFooter,
  renderHeader,
  scoreBadgeColors,
  shortDate,
} from './branding'

/**
 * Still worth showing in the digest: active (not discarded/archived/not-a-fit and
 * not already closed at `now`). Thin alias over the shared isOpportunityActive so
 * the email, the pipeline and the dashboard all count with the exact same rule.
 */
export function isOpportunityStillOpen(
  opp: Pick<Opportunity, 'status' | 'closingDate'>,
  now: Date
): boolean {
  return isOpportunityActive(opp, now)
}

/** The opportunity fields the digest needs to decide visibility. */
export type DigestOpportunityStatus = Pick<Opportunity, 'status' | 'closingDate'>

/**
 * Build the "otros nuevos" list from the classified tenders, dropping any that
 * are already shown as relevant and any whose saved opportunity enrichment later
 * hid (discarded/archived) or that already closed. Without this, a tender filtered
 * out of "relevantes" by isOpportunityStillOpen would reappear one section down,
 * because the only ids excluded from "otros nuevos" are the ones that STAYED
 * relevant. Returns the visible tenders and how many were dropped (for the log).
 */
export function selectOtherTenders(
  allNewTenders: NormalizedTender[],
  relevantOpportunityIds: Set<string>,
  savedStatusByOpportunityId: Map<string, DigestOpportunityStatus>,
  now: Date
): { others: NormalizedTender[]; dropped: number } {
  let dropped = 0
  const others = allNewTenders.filter((tender) => {
    if (relevantOpportunityIds.has(tender.opportunityId)) return false // already shown as relevant
    const saved = savedStatusByOpportunityId.get(tender.opportunityId)
    if (saved && !isOpportunityStillOpen(saved, now)) {
      dropped++
      return false
    }
    return true
  })
  return { others, dropped }
}

interface DueReminder {
  opp: Opportunity
  stage: '3d' | '1d'
}

/**
 * Working opportunities closing within 3 business days that still need a
 * reminder: one at the 3-day mark and one at the 1-day mark, never repeated.
 */
async function getDueClosingReminders(companyId: string): Promise<DueReminder[]> {
  const opps = await prisma.opportunity.findMany({
    where: {
      companyId,
      source: { not: 'onboarding' },
      status: { in: REMINDER_STATUSES },
      closingDate: { gte: montevideoToday(), lte: addCivilDays(montevideoToday(), 6) },
    },
  })
  const now = new Date()
  const due: DueReminder[] = []
  for (const opp of opps) {
    if (!opp.closingDate) continue
    // Never remind about an opportunity that already closed (closingDate earlier
    // today is still >= montevideoToday but is in the past at send time).
    if (isClosingInPast(opp.closingDate, now)) continue
    const businessDays = getBusinessDaysUntilClosing(opp.closingDate)
    if (businessDays <= 1 && !opp.closeReminder1dSentAt) due.push({ opp, stage: '1d' })
    else if (businessDays <= 3 && !opp.closeReminder3dSentAt) due.push({ opp, stage: '3d' })
  }
  return due
}

/** Minimal niche shape the digest needs — high-signal niches detected in a run. */
export interface NicheDigestItem {
  id: string
  label: string
  category: NicheCategory
  failureCount: number
  lastFailureAt: Date
}

const MAX_OTHER_TENDERS = 15

let cachedResend: Resend | null = null

function getResend(): Resend {
  if (!cachedResend) {
    cachedResend = new Resend(process.env.RESEND_API_KEY)
  }
  return cachedResend
}

// ---------------------------------------------------------------------------
// Subject
// ---------------------------------------------------------------------------

/**
 * "Cribal · {companyName} — {headline} · {dd/mm}". The headline is the relevant
 * count when there are relevants, otherwise the new-tender count; niches are
 * appended only when some were detected. No emoji.
 */
export function buildSubject(
  companyName: string,
  relevantCount: number,
  newCount: number,
  nicheCount: number,
  date: Date
): string {
  let headline: string
  if (relevantCount > 0) {
    headline = `${relevantCount} relevante${relevantCount === 1 ? '' : 's'}`
  } else {
    headline = `${newCount} nuevo${newCount === 1 ? '' : 's'} llamado${newCount === 1 ? '' : 's'}`
  }
  if (nicheCount > 0) {
    headline += ` · ${nicheCount} nicho${nicheCount === 1 ? '' : 's'}`
  }
  return `Cribal · ${companyName} — ${headline} · ${shortDate(date)}`
}

// ---------------------------------------------------------------------------
// Stats bar (table-based — reliable across email clients)
// ---------------------------------------------------------------------------

function renderStats(totalFound: number, newToday: number, relevantCount: number): string {
  const cell = (value: number, label: string, valueColor: string, borders: boolean) => `
        <td width="33.33%" align="center" style="padding:16px 8px;${
          borders ? 'border-left:1px solid #1e3a5f;border-right:1px solid #1e3a5f;' : ''
        }">
          <div style="font-size:24px;font-weight:700;color:${valueColor};line-height:1;">${value}</div>
          <div style="font-size:11px;color:#7dd3fc;margin-top:4px;">${label}</div>
        </td>`

  return `
  <tr>
    <td style="background-color:#0c1e3c;padding:0 28px 20px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
        <tr>
          ${cell(totalFound, 'Total encontrados', '#ffffff', false)}
          ${cell(newToday, 'Nuevos hoy', '#ffffff', true)}
          ${cell(relevantCount, 'Relevantes', '#06b6d4', false)}
        </tr>
      </table>
    </td>
  </tr>`
}

// ---------------------------------------------------------------------------
// Content sections
// ---------------------------------------------------------------------------

// --- Shared card pieces -----------------------------------------------------

const CATEGORY_CHIP_MAX = 28

/**
 * Keep the category chip on one line without cutting a word in half: truncate at
 * the last word boundary that fits and add "…". A single over-long word is cut
 * hard (nothing else fits), still with the ellipsis.
 */
function truncateCategoryChip(label: string): string {
  if (label.length <= CATEGORY_CHIP_MAX) return label
  const slice = label.slice(0, CATEGORY_CHIP_MAX - 1)
  const lastSpace = slice.lastIndexOf(' ')
  const base = lastSpace > 0 ? slice.slice(0, lastSpace) : slice
  return `${base.trimEnd()}…`
}

/** The pedido (what is being requested) used as every card's title. */
function pedidoTitle(fields: PedidoFields, itemNames: string[] | undefined): string {
  return escapeHtml(opportunityPedido(fields, itemNames).text)
}

/** Primary CTA present on every card: opens the ficha inside Cribal. */
function primaryButton(href: string): string {
  return `<a href="${href}" target="_blank" style="display:inline-block;font-size:14px;font-weight:600;color:#ffffff;background:#0c1e3c;padding:9px 16px;border-radius:6px;text-decoration:none;">Ver en Cribal →</a>`
}

/** Secondary, low-emphasis link to the original ARCE listing. */
function arceLink(url: string): string {
  return `<a href="${escapeHtml(url)}" target="_blank" style="font-size:12px;color:#64748b;text-decoration:underline;">Ver en ARCE</a>`
}

function fichaHref(oppId: string): string {
  return `${getSiteUrl()}/oportunidades/${oppId}?tab=detalle`
}

/**
 * Order used for "Relevantes" and "Otros nuevos": soonest closing first, nulls
 * last; ties broken by higher puntaje. Stored closings share one wall-time
 * encoding, so comparing getTime() orders them correctly.
 */
function byClosingThenScore(
  a: { closingDate: Date | null; score: number | null },
  b: { closingDate: Date | null; score: number | null }
): number {
  const ca = a.closingDate ? a.closingDate.getTime() : Number.POSITIVE_INFINITY
  const cb = b.closingDate ? b.closingDate.getTime() : Number.POSITIVE_INFINITY
  if (ca !== cb) return ca - cb
  return (b.score ?? 0) - (a.score ?? 0)
}

// --- "Cierran pronto" --------------------------------------------------------

function renderUrgentItem(opp: Opportunity, itemNames: Map<string, string[]>, now: Date): string {
  const closing = opp.closingDate ? escapeHtml(formatClosingDateTime(opp.closingDate)) : ''
  const organismo = opp.organismo ? escapeHtml(opp.organismo) : '—'
  const countdown = opp.closingDate ? escapeHtml(closingCountdownLabel(opp.closingDate, now)) : ''
  const meta = [organismo, closing, `Puntaje ${opp.score}`].filter(Boolean).join(' · ')
  return `
      <a href="${fichaHref(opp.id)}" target="_blank" style="font-size:15px;font-weight:700;color:#0c1e3c;text-decoration:none;">${pedidoTitle(
        opp,
        itemNames.get(opp.id)
      )}</a>
      ${
        countdown
          ? `<div style="font-size:13px;font-weight:700;color:#dc2626;margin-top:4px;">${countdown}</div>`
          : ''
      }
      <div style="font-size:12px;color:#64748b;margin-top:2px;">${meta}</div>
      <div style="margin-top:10px;">${primaryButton(fichaHref(opp.id))}</div>
      <div style="margin-top:8px;">${arceLink(opp.url)}</div>`
}

function renderUrgentSection(
  urgent: Opportunity[],
  itemNames: Map<string, string[]>,
  now: Date
): string {
  if (urgent.length === 0) return ''
  const items = [...urgent]
    .sort(byClosingThenScore)
    .map((opp) => renderUrgentItem(opp, itemNames, now))
    .join('<div style="height:1px;background:#fecaca;margin:14px 0;"></div>')
  return `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-bottom:24px;">
        <tr>
          <td style="background:#fef2f2;border-left:4px solid #dc2626;border-radius:8px;padding:16px;">
            <div style="font-size:12px;font-weight:700;letter-spacing:0.5px;color:#dc2626;margin-bottom:12px;">CIERRAN PRONTO</div>
            ${items}
          </td>
        </tr>
      </table>`
}

// --- "Relevantes para postular" ---------------------------------------------

function renderRelevantCard(opp: Opportunity, itemNames: Map<string, string[]>, now: Date): string {
  const badge = scoreBadgeColors(opp.score)
  const categoryText = categoryLabel(opp.category)
  const category = categoryText ? escapeHtml(truncateCategoryChip(categoryText)) : ''
  const summary = opp.summary ? escapeHtml(opp.summary) : ''
  const play = opp.recommendedPlay ? escapeHtml(opp.recommendedPlay) : ''
  const organismo = opp.organismo ? escapeHtml(opp.organismo) : ''
  const countdown = opp.closingDate ? escapeHtml(closingCountdownLabel(opp.closingDate, now)) : ''
  return `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-bottom:16px;">
        <tr>
          <td style="border:1px solid #e0f2fe;border-radius:8px;padding:16px;background:#ffffff;">
            <span style="display:inline-block;font-weight:700;font-size:13px;padding:3px 10px;border-radius:9999px;color:${badge.color};background:${badge.background};">Puntaje ${opp.score}</span>
            ${
              category
                ? `<span style="display:inline-block;margin-left:6px;font-size:12px;padding:3px 10px;border-radius:9999px;white-space:nowrap;color:#0e7490;background:#e0f2fe;">${category}</span>`
                : ''
            }
            <div style="font-size:16px;font-weight:600;color:#0c1e3c;margin-top:10px;">${pedidoTitle(
              opp,
              itemNames.get(opp.id)
            )}</div>
            ${organismo ? `<div style="font-size:13px;color:#64748b;margin-top:4px;">${organismo}</div>` : ''}
            ${
              countdown
                ? `<div style="font-size:13px;font-weight:600;color:#dc2626;margin-top:4px;">${countdown}</div>`
                : `<div style="font-size:13px;font-weight:600;color:#b45309;margin-top:4px;">${escapeHtml(UNKNOWN_CLOSING_LABEL)}</div>`
            }
            ${summary ? `<div style="font-size:14px;color:#0c1e3c;margin-top:8px;">${summary}</div>` : ''}
            ${
              play
                ? `<div style="font-size:14px;color:#0c1e3c;margin-top:8px;"><strong>Ángulo comercial:</strong> ${play}</div>`
                : ''
            }
            <div style="margin-top:14px;">${primaryButton(fichaHref(opp.id))}</div>
            <div style="margin-top:8px;">${arceLink(opp.url)}</div>
          </td>
        </tr>
      </table>`
}

function renderRelevantSection(
  relevant: Opportunity[],
  itemNames: Map<string, string[]>,
  now: Date
): string {
  if (relevant.length === 0) {
    // No empty block — just one explanatory line.
    return `<div style="font-size:14px;color:#64748b;margin-bottom:8px;">Sin oportunidades relevantes hoy. Abajo, los llamados nuevos del período.</div>`
  }
  const ordered = [...relevant].sort(byClosingThenScore)
  return `
      <div style="font-size:18px;font-weight:700;color:#0c1e3c;margin:0 0 16px 0;">Relevantes para postular (${relevant.length})</div>
      ${ordered.map((opp) => renderRelevantCard(opp, itemNames, now)).join('')}`
}

// --- "Otros llamados nuevos" -------------------------------------------------

// A compact row for a new tender. When a saved opportunity exists we use its
// pedido, closing date, puntaje and ficha link; otherwise we fall back to the
// tender text and the opportunities list, so the primary CTA always stays inside
// Cribal.
interface OtherCard {
  pedidoFields: PedidoFields
  itemNames: string[] | undefined
  organismo: string | null
  closingDate: Date | null
  score: number | null
  fichaHref: string
  arceUrl: string
}

function toOtherCard(
  tender: NormalizedTender,
  otherOpps: Map<string, Opportunity>,
  itemNames: Map<string, string[]>
): OtherCard {
  const opp = otherOpps.get(tender.opportunityId)
  if (opp) {
    return {
      pedidoFields: opp,
      itemNames: itemNames.get(opp.id),
      organismo: opp.organismo,
      closingDate: opp.closingDate,
      score: opp.score,
      fichaHref: fichaHref(opp.id),
      arceUrl: opp.url,
    }
  }
  return {
    pedidoFields: {
      title: tender.title,
      organismo: tender.organismo || null,
      description: tender.description || null,
      objectDescription: null,
    },
    itemNames: undefined,
    organismo: tender.organismo || null,
    closingDate: null,
    score: null,
    fichaHref: `${getSiteUrl()}/oportunidades`,
    arceUrl: tender.url,
  }
}

function renderOtherCard(card: OtherCard, now: Date): string {
  const organismo = card.organismo ? escapeHtml(card.organismo) : ''
  const metaBits = [
    card.closingDate ? escapeHtml(closingCountdownLabel(card.closingDate, now)) : '',
    card.score !== null ? `Puntaje ${card.score}` : '',
  ].filter(Boolean)
  return `
      <div style="padding:12px 0;border-top:1px solid #e0f2fe;">
        <div style="font-size:14px;font-weight:600;color:#0c1e3c;">${pedidoTitle(
          card.pedidoFields,
          card.itemNames
        )}</div>
        ${organismo ? `<div style="font-size:12px;color:#94a3b8;margin-top:2px;">${organismo}</div>` : ''}
        ${
          metaBits.length > 0
            ? `<div style="font-size:12px;color:#64748b;margin-top:2px;">${metaBits.join(' · ')}</div>`
            : ''
        }
        <div style="margin-top:8px;">${primaryButton(card.fichaHref)}</div>
        <div style="margin-top:6px;">${arceLink(card.arceUrl)}</div>
      </div>`
}

function renderOtherSection(
  others: NormalizedTender[],
  otherOpps: Map<string, Opportunity>,
  itemNames: Map<string, string[]>,
  now: Date
): string {
  const heading = `<div style="font-size:18px;font-weight:700;color:#0c1e3c;margin:24px 0 8px 0;">Otros llamados nuevos (${others.length})</div>`
  if (others.length === 0) {
    return `${heading}<div style="font-size:14px;color:#64748b;">No hay otros llamados nuevos hoy.</div>`
  }
  const cards = others.map((t) => toOtherCard(t, otherOpps, itemNames)).sort(byClosingThenScore)
  const shown = cards.slice(0, MAX_OTHER_TENDERS)
  const rest = cards.length - shown.length
  const more =
    rest > 0
      ? `<div style="padding-top:12px;"><a href="${getSiteUrl()}/oportunidades" target="_blank" style="font-size:13px;font-weight:600;color:#06b6d4;text-decoration:none;">y ${rest} llamado${rest === 1 ? '' : 's'} más — ver todos en Cribal →</a></div>`
      : ''
  return `${heading}${shown.map((card) => renderOtherCard(card, now)).join('')}${more}`
}

function nicheCategoryLabel(category: NicheCategory): string {
  return NICHE_CATEGORY_LABELS[category]
}

function renderNicheItem(niche: NicheDigestItem): string {
  const link = `${getSiteUrl()}/nichos/${niche.id}`
  const category = escapeHtml(nicheCategoryLabel(niche.category))
  const relative = escapeHtml(formatRelativeTime(niche.lastFailureAt))
  return `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-bottom:12px;">
        <tr>
          <td style="border:1px solid #e0f2fe;border-left:4px solid #8b5cf6;border-radius:8px;padding:14px;background:#ffffff;">
            <div style="font-size:15px;font-weight:600;color:#0c1e3c;">${escapeHtml(niche.label)}</div>
            <div style="font-size:13px;color:#64748b;margin-top:4px;">${category} · ${niche.failureCount} llamado${niche.failureCount === 1 ? '' : 's'} fallido${niche.failureCount === 1 ? '' : 's'} · último ${relative}</div>
            <div style="margin-top:6px;"><a href="${link}" target="_blank" style="font-size:13px;font-weight:600;color:#06b6d4;text-decoration:none;">Ver nicho →</a></div>
          </td>
        </tr>
      </table>`
}

function renderNichesSection(niches: NicheDigestItem[]): string {
  if (niches.length === 0) return ''
  return `
      <div style="font-size:18px;font-weight:700;color:#0c1e3c;margin:24px 0 16px 0;">Nichos detectados (${niches.length})</div>
      ${niches.map(renderNicheItem).join('')}`
}

/** Extra data the content needs to render pedido titles and link to fichas. */
export interface DigestRenderOptions {
  /** Item names per opportunity id, for the pedido (same grouping as the lists). */
  itemNames?: Map<string, string[]>
  /** Saved opportunity per external opportunityId, for the "otros nuevos" rows. */
  otherOpps?: Map<string, Opportunity>
  /** Reference instant for the closing countdown labels. */
  now?: Date
  /** One-click link to manage/stop notifications (shown in the footer). */
  unsubscribeUrl?: string
}

function renderContent(
  relevant: Opportunity[],
  others: NormalizedTender[],
  urgent: Opportunity[],
  niches: NicheDigestItem[],
  itemNames: Map<string, string[]>,
  otherOpps: Map<string, Opportunity>,
  now: Date
): string {
  return `
  <tr>
    <td style="background:#ffffff;padding:24px 28px;">
      ${renderUrgentSection(urgent, itemNames, now)}
      ${renderRelevantSection(relevant, itemNames, now)}
      ${renderOtherSection(others, otherOpps, itemNames, now)}
      ${renderNichesSection(niches)}
    </td>
  </tr>`
}

export function buildDigestHtml(
  savedOpportunities: Opportunity[],
  otherTenders: NormalizedTender[],
  urgentOpportunities: Opportunity[],
  niches: NicheDigestItem[],
  company: CompanyConfig,
  dateLabel: string,
  totalFound: number,
  options: DigestRenderOptions = {}
): string {
  const relevantCount = savedOpportunities.length
  const newToday = relevantCount + otherTenders.length
  const itemNames = options.itemNames ?? new Map<string, string[]>()
  const otherOpps = options.otherOpps ?? new Map<string, Opportunity>()
  const now = options.now ?? new Date()
  const footerNote = options.unsubscribeUrl
    ? `<a href="${options.unsubscribeUrl}" target="_blank" style="color:#7dd3fc;text-decoration:underline;">Cambiar mis notificaciones</a>`
    : undefined

  return emailShell(`
    ${renderHeader(company.companyName, dateLabel)}
    ${renderStats(totalFound, newToday, relevantCount)}
    ${renderContent(
      savedOpportunities,
      otherTenders,
      urgentOpportunities,
      niches,
      itemNames,
      otherOpps,
      now
    )}
    ${renderFooter(footerNote)}
  `)
}

// ---------------------------------------------------------------------------
// Plain-text alternative (built from the same data, not stripped from the HTML)
// ---------------------------------------------------------------------------

function urgentTextLines(urgent: Opportunity[], itemNames: Map<string, string[]>, now: Date): string[] {
  if (urgent.length === 0) return []
  const lines = ['CIERRAN PRONTO']
  for (const opp of [...urgent].sort(byClosingThenScore)) {
    const closing = opp.closingDate ? formatClosingDateTime(opp.closingDate) : ''
    const countdown = opp.closingDate ? closingCountdownLabel(opp.closingDate, now) : ''
    const meta = [opp.organismo ?? '—', closing, `Puntaje ${opp.score}`].filter(Boolean).join(' · ')
    lines.push(`- ${opportunityPedido(opp, itemNames.get(opp.id)).text}${countdown ? ` — ${countdown}` : ''}`)
    lines.push(`  ${meta}`)
    lines.push(`  Ver en Cribal: ${fichaHref(opp.id)}`)
    lines.push(`  Ver en ARCE: ${opp.url}`)
  }
  return lines
}

function relevantTextLines(relevant: Opportunity[], itemNames: Map<string, string[]>, now: Date): string[] {
  if (relevant.length === 0) {
    return ['Sin oportunidades relevantes hoy. Abajo, los llamados nuevos del período.']
  }
  const lines = [`RELEVANTES PARA POSTULAR (${relevant.length})`]
  for (const opp of [...relevant].sort(byClosingThenScore)) {
    const countdown = opp.closingDate ? closingCountdownLabel(opp.closingDate, now) : UNKNOWN_CLOSING_LABEL
    lines.push(`- ${opportunityPedido(opp, itemNames.get(opp.id)).text} — Puntaje ${opp.score} — ${countdown}`)
    if (opp.organismo) lines.push(`  ${opp.organismo}`)
    lines.push(`  Ver en Cribal: ${fichaHref(opp.id)}`)
    lines.push(`  Ver en ARCE: ${opp.url}`)
  }
  return lines
}

function otherTextLines(
  others: NormalizedTender[],
  otherOpps: Map<string, Opportunity>,
  itemNames: Map<string, string[]>,
  now: Date
): string[] {
  const lines = [`OTROS LLAMADOS NUEVOS (${others.length})`]
  if (others.length === 0) {
    lines.push('No hay otros llamados nuevos hoy.')
    return lines
  }
  const cards = others.map((t) => toOtherCard(t, otherOpps, itemNames)).sort(byClosingThenScore)
  const shown = cards.slice(0, MAX_OTHER_TENDERS)
  for (const card of shown) {
    const bits = [
      card.closingDate ? closingCountdownLabel(card.closingDate, now) : '',
      card.score !== null ? `Puntaje ${card.score}` : '',
    ].filter(Boolean)
    lines.push(`- ${opportunityPedido(card.pedidoFields, card.itemNames).text}${bits.length ? ` — ${bits.join(' · ')}` : ''}`)
    if (card.organismo) lines.push(`  ${card.organismo}`)
    lines.push(`  Ver en Cribal: ${card.fichaHref}`)
    lines.push(`  Ver en ARCE: ${card.arceUrl}`)
  }
  const rest = cards.length - shown.length
  if (rest > 0) lines.push(`y ${rest} llamado${rest === 1 ? '' : 's'} más: ${getSiteUrl()}/oportunidades`)
  return lines
}

function nichesTextLines(niches: NicheDigestItem[]): string[] {
  if (niches.length === 0) return []
  const lines = [`NICHOS DETECTADOS (${niches.length})`]
  for (const niche of niches) {
    lines.push(
      `- ${niche.label} — ${nicheCategoryLabel(niche.category)} · ${niche.failureCount} llamado${niche.failureCount === 1 ? '' : 's'} fallido${niche.failureCount === 1 ? '' : 's'}`
    )
    lines.push(`  Ver nicho: ${getSiteUrl()}/nichos/${niche.id}`)
  }
  return lines
}

/** Plain-text version of the digest, mirroring buildDigestHtml from the same data. */
export function buildDigestText(
  savedOpportunities: Opportunity[],
  otherTenders: NormalizedTender[],
  urgentOpportunities: Opportunity[],
  niches: NicheDigestItem[],
  company: CompanyConfig,
  dateLabel: string,
  totalFound: number,
  options: DigestRenderOptions = {}
): string {
  const itemNames = options.itemNames ?? new Map<string, string[]>()
  const otherOpps = options.otherOpps ?? new Map<string, Opportunity>()
  const now = options.now ?? new Date()
  const relevantCount = savedOpportunities.length
  const newToday = relevantCount + otherTenders.length

  const blocks: string[][] = [
    [`Cribal — ${company.companyName}`, dateLabel],
    [`${newToday} llamados nuevos · ${relevantCount} relevantes · ${totalFound} encontrados en total`],
    urgentTextLines(urgentOpportunities, itemNames, now),
    relevantTextLines(savedOpportunities, itemNames, now),
    otherTextLines(otherTenders, otherOpps, itemNames, now),
    nichesTextLines(niches),
    ['—', `Abrir Cribal: ${getSiteUrl()}/tablero`, 'Inteligencia de oportunidades'],
  ]
  if (options.unsubscribeUrl) {
    blocks.push([`Para cambiar tus notificaciones: ${options.unsubscribeUrl}`])
  }
  return blocks
    .filter((b) => b.length > 0)
    .map((b) => b.join('\n'))
    .join('\n\n')
}

/**
 * Send the daily digest email via Resend. Relevant opportunities render as full
 * cards; other new tenders as a compact list; niches (high-signal, new) as their
 * own section. Nothing is sent when there are no opportunities and no tenders.
 */
export async function sendDigest(
  savedOpportunities: Opportunity[],
  allNewTenders: NormalizedTender[],
  company: CompanyConfig,
  runId: string,
  niches: NicheDigestItem[] = []
): Promise<void> {
  const now = new Date()

  // Only still-open opportunities count and show as relevant: an expired (closing
  // already passed at send time) or discarded/archived tender must never appear
  // in the email nor be counted. Unknown closing date → treated as open.
  const relevant = savedOpportunities.filter((o) => isOpportunityStillOpen(o, now))
  const hasRelevant = relevant.length > 0
  const relevantDropped = savedOpportunities.length - relevant.length

  // Section 2 ("otros nuevos") lists classified tenders not shown as relevant. A
  // tender whose saved opportunity enrichment later hid (e.g. an awarded Compra
  // Directa marked DESCARTADA) or that already closed must not appear here either,
  // so look up the saved status of the candidates and drop the hidden/closed ones.
  const savedIds = new Set(relevant.map((o) => o.opportunityId))
  const candidateIds = allNewTenders
    .map((t) => t.opportunityId)
    .filter((id) => !savedIds.has(id))
  // Full rows (not a narrow select): besides the status/closing guard, the
  // "otros nuevos" rows reuse the saved opportunity's pedido, puntaje, closing
  // date and ficha link when one exists.
  const savedRows =
    candidateIds.length > 0
      ? await prisma.opportunity.findMany({
          where: { companyId: company.id, opportunityId: { in: candidateIds } },
        })
      : []
  const savedStatusMap = new Map<string, DigestOpportunityStatus>(
    savedRows.map((r) => [r.opportunityId, r])
  )
  const otherOpps = new Map<string, Opportunity>(savedRows.map((r) => [r.opportunityId, r]))
  const { others: otherTenders, dropped: othersDropped } = selectOtherTenders(
    allNewTenders,
    savedIds,
    savedStatusMap,
    now
  )

  const digestDropped = relevantDropped + othersDropped
  if (digestDropped > 0) {
    console.log(`[CRIBAL][EMAIL] descartadas_en_digest=${digestDropped} (run ${runId})`)
  }

  // "Algo que importa" = a new relevant opportunity, or a closing reminder due
  // for an opportunity the user is working on.
  const dueReminders = await getDueClosingReminders(company.id)
  const hasReminderDue = dueReminders.length > 0

  // In "only when relevant" mode, send only when there is a relevant match or a
  // closing reminder is due.
  if (company.emailOnlyWhenRelevant && !hasRelevant && !hasReminderDue) {
    console.log(
      `[CRIBAL][EMAIL] Omitiendo email para ${company.companyName} — sin relevantes ni recordatorios y modo solo-relevantes activo (run ${runId})`
    )
    return
  }

  // Nothing worth an email: no relevant, no visible new tender (after dropping
  // hidden/closed ones), and no reminder due.
  if (!hasRelevant && otherTenders.length === 0 && !hasReminderDue) {
    console.log(
      `[CRIBAL][EMAIL] Sin oportunidades, llamados nuevos ni recordatorios — no se envía email (run ${runId})`
    )
    return
  }

  // Urgent section: opportunities closing within 3 business days that have NOT
  // already closed by the moment the email is sent.
  const urgentOpportunities = (await getUrgentOpportunities(company.id)).filter(
    (opp) =>
      opp.closingDate !== null &&
      !isClosingInPast(opp.closingDate, now) &&
      getBusinessDaysUntilClosing(opp.closingDate) <= 3
  )

  const relevantCount = relevant.length
  // Counts never include discarded/closed tenders: the new-llamados headline and
  // the "Total encontrados" stat are based on what is actually shown.
  const newCount = relevantCount + otherTenders.length
  const subject = buildSubject(company.companyName, relevantCount, newCount, niches.length, now)

  // Item names for the pedido titles (same grouping as the lists), loaded once
  // for every opportunity we render: relevant + urgent + the saved opps behind
  // the "otros nuevos" rows. Deduped by id.
  const renderable = new Map<string, Opportunity>()
  for (const opp of [...relevant, ...urgentOpportunities, ...otherOpps.values()]) {
    renderable.set(opp.id, opp)
  }
  const itemNames = await loadPedidoItemNames([...renderable.values()])

  // Send one message per recipient so each carries a one-click unsubscribe token
  // scoped to THAT address. A single multi-recipient send would share one token,
  // and a mailbox provider's one-click POST could then remove the wrong person.
  // An empty list simply loops zero times (no send, no throw).
  for (const recipient of company.notificationEmails) {
    const unsubTarget: UnsubscribeTarget = {
      t: 'digest',
      companyId: company.id,
      email: recipient,
    }
    const renderOptions = {
      itemNames,
      otherOpps,
      now,
      unsubscribeUrl: unsubscribeUrl(unsubTarget),
    }
    const html = buildDigestHtml(
      relevant,
      otherTenders,
      urgentOpportunities,
      niches,
      company,
      longDate(now),
      newCount,
      renderOptions
    )
    const text = buildDigestText(
      relevant,
      otherTenders,
      urgentOpportunities,
      niches,
      company,
      longDate(now),
      newCount,
      renderOptions
    )

    await getResend().emails.send({
      from: getEmailFrom(),
      to: recipient,
      subject,
      html,
      text,
      replyTo: getEmailReplyTo(),
      headers: unsubscribeHeaders(unsubTarget),
    })
  }

  // Mark the closing reminders included in this email so they are not repeated.
  for (const { opp, stage } of dueReminders) {
    await prisma.opportunity.update({
      where: { id: opp.id },
      data: stage === '1d' ? { closeReminder1dSentAt: now } : { closeReminder3dSentAt: now },
    })
  }

  console.log(
    `[CRIBAL][EMAIL] Email enviado a ${company.notificationEmails.join(', ')} — ${relevantCount} relevantes, ${otherTenders.length} otros nuevos, ${dueReminders.length} recordatorios`
  )
}
