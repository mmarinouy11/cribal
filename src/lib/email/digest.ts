import { Resend } from 'resend'
import { UNKNOWN_CLOSING_LABEL } from '@/lib/opportunities/closing-evidence'
import { type CompanyConfig, type NicheCategory, type Opportunity } from '@prisma/client'
import { getUrgentOpportunities, getBusinessDaysUntilClosing } from '../pipeline/urgency'
import { dueGestiones, dueLabel, GESTION_BUSINESS_DAYS, type GestionItem } from './gestiones'
import { loadGestionSources } from './gestiones-load'
import { dbSendLog, montevideoDay, sendOnce, type SendLog } from './send-log'
import { NICHE_CATEGORY_LABELS } from '../niches/labels'
import { categoryLabel } from '../categories'
import { isClosingInPast, formatClosingDateTime } from '../dates'
import { isOpportunityActive } from '../opportunities/active'
import { opportunityPedido, type PedidoFields } from '../opportunities/opportunity-labels'
import { withFallbackBuyers } from '../opportunities/buyer'
import { loadPedidoItemNames } from '../opportunities/pedido-items'
import { closingColor, closingLabel } from '@/lib/closing-label'
import { isClosingToday } from '@/lib/urgency-utils'

import { plural, pluralWord } from '@/lib/text/plural'
import { formatRelativeTime, truncateAtWord, truncateSummary } from '../format'
import { getSiteUrl } from '@/lib/site-url'
import { lastDigestAt, loadDigestResults, type DigestResult } from '@/lib/award-followup/notices'
import { digestSendLogLine, digestSkipLogLine, shouldSendDigest, type DigestDecision, type DigestRuleInput } from './digest-rules'
import { getEmailFrom, getEmailReplyTo } from './sender'
import { unsubscribeHeaders, unsubscribeUrl, type UnsubscribeTarget } from './unsubscribe'
import {
  emailShell,
  escapeHtml,
  longDate,
  renderFooter,
  renderHeader,
  scoreBadgeColors,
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

/** Minimal niche shape the digest needs — high-signal niches detected in a run. */
export interface NicheDigestItem {
  id: string
  label: string
  category: NicheCategory
  failureCount: number
  lastFailureAt: Date
}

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

/** What the digest carries, for its subject. */
export interface DigestCounts {
  /** "Relevantes para postular". */
  relevant: number
  /** "Próximos cierres": from tomorrow on. */
  closings: number
  /** "Gestiones que vencen". */
  gestiones: number
  /** "Resultados": new opening records / adjudications. */
  results?: number
}

/** "2 relevantes · 1 cierre próximo · 1 resultado": only the non-empty parts. */
function countParts(counts: DigestCounts): string[] {
  const parts: string[] = []
  if (counts.relevant > 0) parts.push(plural(counts.relevant, 'relevante', 'relevantes'))
  if (counts.closings > 0) parts.push(plural(counts.closings, 'cierre próximo', 'cierres próximos'))
  if (counts.gestiones > 0) parts.push(plural(counts.gestiones, 'gestión por vencer', 'gestiones por vencer'))
  if ((counts.results ?? 0) > 0) parts.push(plural(counts.results ?? 0, 'resultado', 'resultados'))
  return parts
}

/**
 * "Cribal · Malu panadería — 1 cierre próximo", "Cribal · Visuar Uruguay —
 * 2 relevantes · 1 resultado": what the e-mail carries, only the non-empty
 * parts. Never a countdown ("Cierra en 1 día") — closings are counted, not timed.
 */
export function buildSubject(companyName: string, counts: DigestCounts): string {
  return `Cribal · ${companyName} — ${countParts(counts).join(' · ') || 'Resumen del día'}`
}

/** "2 relevantes · 1 cierre próximo · 0 resultados" (the text version's header line). Pure. */
export function digestHeadline(relevant: number, closings: number, results: number): string {
  return [
    plural(relevant, 'relevante', 'relevantes'),
    plural(closings, 'cierre próximo', 'cierres próximos'),
    plural(results, 'resultado', 'resultados'),
  ].join(' · ')
}

// ---------------------------------------------------------------------------
// Stats bar (table-based — reliable across email clients)
// ---------------------------------------------------------------------------

function renderStats(relevantCount: number, closings: number, results: number): string {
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
          ${cell(relevantCount, pluralWord(relevantCount, 'Relevante', 'Relevantes'), '#06b6d4', false)}
          ${cell(closings, pluralWord(closings, 'Cierre próximo', 'Cierres próximos'), '#ffffff', true)}
          ${cell(results, pluralWord(results, 'Resultado', 'Resultados'), '#ffffff', false)}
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

// --- "Próximos cierres" (from tomorrow; today's are in the morning e-mail) ----

function renderUrgentItem(opp: Opportunity, itemNames: Map<string, string[]>, now: Date): string {
  const closing = opp.closingDate ? escapeHtml(formatClosingDateTime(opp.closingDate)) : ''
  // No organismo (none stored and no fallback): the segment is left out, never "— ·".
  const organismo = opp.organismo?.trim() ? escapeHtml(opp.organismo.trim()) : ''
  const countdown = opp.closingDate ? escapeHtml(closingLabel(opp.closingDate, now)) : ''
  const meta = [organismo, closing, `Puntaje ${opp.score}`].filter(Boolean).join(' · ')
  return `
      <a href="${fichaHref(opp.id)}" target="_blank" style="font-size:15px;font-weight:700;color:#0c1e3c;text-decoration:none;">${pedidoTitle(
        opp,
        itemNames.get(opp.id)
      )}</a>
      ${
        countdown
          ? `<div style="font-size:13px;font-weight:700;color:${closingColor(opp.closingDate as Date, now)};margin-top:4px;">${countdown}</div>`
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
    .join('<div style="height:1px;background:#e2e8f0;margin:14px 0;"></div>')
  return `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0;">
        <tr>
          <td style="background:#f8fafc;border-left:4px solid #0c1e3c;border-radius:8px;padding:16px;">
            <div style="font-size:12px;font-weight:700;letter-spacing:0.5px;color:#0c1e3c;margin-bottom:12px;">PRÓXIMOS CIERRES (${urgent.length})</div>
            ${items}
          </td>
        </tr>
      </table>`
}

// --- "Relevantes para postular" ---------------------------------------------

function renderRelevantCard(opp: Opportunity, itemNames: Map<string, string[]>, now: Date): string {
  const badge = scoreBadgeColors(opp.score)
  const categoryText = categoryLabel(opp.category)
  const category = categoryText ? escapeHtml(truncateAtWord(categoryText, CATEGORY_CHIP_MAX)) : ''
  const summary = opp.summary ? escapeHtml(truncateSummary(opp.summary)) : ''
  const play = opp.recommendedPlay ? escapeHtml(opp.recommendedPlay) : ''
  const organismo = opp.organismo ? escapeHtml(opp.organismo) : ''
  const countdown = opp.closingDate ? escapeHtml(closingLabel(opp.closingDate, now)) : ''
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
                ? `<div style="font-size:13px;font-weight:600;color:${closingColor(opp.closingDate as Date, now)};margin-top:4px;">${countdown}</div>`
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
  // No empty section.
  if (relevant.length === 0) return ''
  const ordered = [...relevant].sort(byClosingThenScore)
  return `
      <div style="font-size:18px;font-weight:700;color:#0c1e3c;margin:0 0 16px 0;">Relevantes para postular (${relevant.length})</div>
      ${ordered.map((opp) => renderRelevantCard(opp, itemNames, now)).join('')}`
}

// --- "Gestiones que vencen" -------------------------------------------------

function gestionLine(g: GestionItem, now: Date): string {
  return `${g.title} · ${dueLabel(g.dueAt, now)} · ${g.ref}`
}

function renderGestionesSection(gestiones: readonly GestionItem[], now: Date): string {
  if (gestiones.length === 0) return ''
  const rows = gestiones
    .map(
      (g) => `
        <div style="padding:8px 0;border-top:1px solid #e0f2fe;font-size:14px;color:#0c1e3c;">
          ${g.exclusionary ? '<span style="display:inline-block;font-size:11px;font-weight:700;color:#b91c1c;background:#fee2e2;padding:2px 6px;border-radius:4px;margin-right:6px;">Excluyente</span>' : ''}<a href="${getSiteUrl()}/oportunidades/${g.opportunityId}?tab=propuesta" target="_blank" style="color:#0c1e3c;text-decoration:none;">${escapeHtml(gestionLine(g, now))}</a>
        </div>`
    )
    .join('')
  return `
      <div style="font-size:18px;font-weight:700;color:#0c1e3c;margin:24px 0 8px 0;">Gestiones que vencen (${gestiones.length})</div>
      <div style="font-size:12px;color:#64748b;margin-bottom:4px;">En los próximos ${GESTION_BUSINESS_DAYS} días hábiles, de los llamados que estás procesando. Marcalas como hechas en la pestaña Propuesta.</div>
      ${rows}`
}

function renderResultsSection(results: readonly DigestResult[]): string {
  if (results.length === 0) return ''
  const rows = results
    .map(
      (r) => `
        <div style="padding:8px 0;border-top:1px solid #e0f2fe;font-size:14px;color:#0c1e3c;">
          <a href="${fichaHref(r.opportunityId)}" target="_blank" style="color:#0c1e3c;text-decoration:none;">${escapeHtml(r.text)}</a>
          ${r.organismo ? `<div style="font-size:12px;color:#64748b;margin-top:2px;">${escapeHtml(r.organismo)}</div>` : ''}
        </div>`
    )
    .join('')
  return `
      <div style="font-size:18px;font-weight:700;color:#0c1e3c;margin:24px 0 8px 0;">Resultados (${results.length})</div>
      <div style="font-size:12px;color:#64748b;margin-bottom:4px;">Actas de apertura y adjudicaciones de los llamados que seguís.</div>
      ${rows}`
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
            <div style="font-size:13px;color:#64748b;margin-top:4px;">${category} · ${plural(niche.failureCount, 'llamado fallido', 'llamados fallidos')} · último ${relative}</div>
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
  /** Reference instant for the closing countdown labels. */
  now?: Date
  /** One-click link to manage/stop notifications (shown in the footer). */
  unsubscribeUrl?: string
  /** "Gestiones que vencen" (from tomorrow through the 3rd business day). */
  gestiones?: GestionItem[]
  /** "Resultados": opening records and adjudications new since the last digest. */
  results?: DigestResult[]
}

// Order: 1) "Relevantes para postular", 2) "Próximos cierres", 3) "Resultados",
// 4) "Gestiones que vencen", then niches. Tenders the AI scored below the
// company's minimum are not listed (CRIBA2: they were noise).
function renderContent(
  relevant: Opportunity[],
  urgent: Opportunity[],
  niches: NicheDigestItem[],
  itemNames: Map<string, string[]>,
  now: Date,
  gestiones: readonly GestionItem[],
  results: readonly DigestResult[]
): string {
  return `
  <tr>
    <td style="background:#ffffff;padding:24px 28px;">
      ${renderRelevantSection(relevant, itemNames, now)}
      ${renderUrgentSection(urgent, itemNames, now)}
      ${renderResultsSection(results)}
      ${renderGestionesSection(gestiones, now)}
      ${renderNichesSection(niches)}
    </td>
  </tr>`
}

export function buildDigestHtml(
  savedOpportunities: Opportunity[],
  urgentOpportunities: Opportunity[],
  niches: NicheDigestItem[],
  company: CompanyConfig,
  dateLabel: string,
  options: DigestRenderOptions = {}
): string {
  const itemNames = options.itemNames ?? new Map<string, string[]>()
  const now = options.now ?? new Date()
  const footerNote = options.unsubscribeUrl
    ? `<a href="${options.unsubscribeUrl}" target="_blank" style="color:#7dd3fc;text-decoration:underline;">Cambiar mis notificaciones</a>`
    : undefined

  return emailShell(`
    ${renderHeader(company.companyName, dateLabel)}
    ${renderStats(savedOpportunities.length, urgentOpportunities.length, (options.results ?? []).length)}
    ${renderContent(
      savedOpportunities,
      urgentOpportunities,
      niches,
      itemNames,
      now,
      options.gestiones ?? [],
      options.results ?? []
    )}
    ${renderFooter(footerNote)}
  `)
}

// ---------------------------------------------------------------------------
// Plain-text alternative (built from the same data, not stripped from the HTML)
// ---------------------------------------------------------------------------

function urgentTextLines(urgent: Opportunity[], itemNames: Map<string, string[]>, now: Date): string[] {
  if (urgent.length === 0) return []
  const lines = [`PRÓXIMOS CIERRES (${urgent.length})`]
  for (const opp of [...urgent].sort(byClosingThenScore)) {
    const closing = opp.closingDate ? formatClosingDateTime(opp.closingDate) : ''
    const countdown = opp.closingDate ? closingLabel(opp.closingDate, now) : ''
    const meta = [opp.organismo?.trim() ?? '', closing, `Puntaje ${opp.score}`].filter(Boolean).join(' · ')
    lines.push(`- ${opportunityPedido(opp, itemNames.get(opp.id)).text}${countdown ? ` — ${countdown}` : ''}`)
    lines.push(`  ${meta}`)
    lines.push(`  Ver en Cribal: ${fichaHref(opp.id)}`)
    lines.push(`  Ver en ARCE: ${opp.url}`)
  }
  return lines
}

function relevantTextLines(relevant: Opportunity[], itemNames: Map<string, string[]>, now: Date): string[] {
  if (relevant.length === 0) return []
  const lines = [`RELEVANTES PARA POSTULAR (${relevant.length})`]
  for (const opp of [...relevant].sort(byClosingThenScore)) {
    const countdown = opp.closingDate ? closingLabel(opp.closingDate, now) : UNKNOWN_CLOSING_LABEL
    lines.push(`- ${opportunityPedido(opp, itemNames.get(opp.id)).text} — Puntaje ${opp.score} — ${countdown}`)
    if (opp.organismo) lines.push(`  ${opp.organismo}`)
    if (opp.summary) lines.push(`  ${truncateSummary(opp.summary)}`)
    lines.push(`  Ver en Cribal: ${fichaHref(opp.id)}`)
    lines.push(`  Ver en ARCE: ${opp.url}`)
  }
  return lines
}

function resultsTextLines(results: readonly DigestResult[]): string[] {
  if (results.length === 0) return []
  const lines = [`RESULTADOS (${results.length})`]
  for (const r of results) {
    lines.push(`- ${r.text}`)
    if (r.organismo) lines.push(`  ${r.organismo}`)
    lines.push(`  ${fichaHref(r.opportunityId)}`)
  }
  return lines
}

function gestionesTextLines(gestiones: readonly GestionItem[], now: Date): string[] {
  if (gestiones.length === 0) return []
  const lines = [`GESTIONES QUE VENCEN (${gestiones.length})`]
  for (const g of gestiones) {
    lines.push(`- ${g.exclusionary ? '[Excluyente] ' : ''}${gestionLine(g, now)}`)
    lines.push(`  ${getSiteUrl()}/oportunidades/${g.opportunityId}?tab=propuesta`)
  }
  return lines
}

function nichesTextLines(niches: NicheDigestItem[]): string[] {
  if (niches.length === 0) return []
  const lines = [`NICHOS DETECTADOS (${niches.length})`]
  for (const niche of niches) {
    lines.push(
      `- ${niche.label} — ${nicheCategoryLabel(niche.category)} · ${plural(niche.failureCount, 'llamado fallido', 'llamados fallidos')}`
    )
    lines.push(`  Ver nicho: ${getSiteUrl()}/nichos/${niche.id}`)
  }
  return lines
}

/** Plain-text version of the digest, mirroring buildDigestHtml from the same data. */
export function buildDigestText(
  savedOpportunities: Opportunity[],
  urgentOpportunities: Opportunity[],
  niches: NicheDigestItem[],
  company: CompanyConfig,
  dateLabel: string,
  options: DigestRenderOptions = {}
): string {
  const itemNames = options.itemNames ?? new Map<string, string[]>()
  const now = options.now ?? new Date()

  const blocks: string[][] = [
    [`Cribal — ${company.companyName}`, dateLabel],
    [digestHeadline(savedOpportunities.length, urgentOpportunities.length, (options.results ?? []).length)],
    relevantTextLines(savedOpportunities, itemNames, now),
    urgentTextLines(urgentOpportunities, itemNames, now),
    resultsTextLines(options.results ?? []),
    gestionesTextLines(options.gestiones ?? [], now),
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
 * "Próximos cierres": open calls closing from TOMORROW through the 3rd
 * business day, except those the digest already shows as new. Pure.
 */
export function upcomingClosings(candidates: readonly Opportunity[], shownIds: ReadonlySet<string>, now: Date): Opportunity[] {
  return candidates.filter(
    (opp) =>
      !shownIds.has(opp.id) &&
      opp.closingDate !== null &&
      !isClosingInPast(opp.closingDate, now) &&
      !isClosingToday(opp.closingDate, now) &&
      getBusinessDaysUntilClosing(opp.closingDate, now) <= 3
  )
}

/** One recipient's digest, ready to send. */
export interface DigestMessage {
  recipient: string
  subject: string
  html: string
  text: string
  headers: Record<string, string>
}

/** The digest of a company as it would go out now: whether it is sent (and why), and its messages. */
export interface PreparedDigest {
  decision: DigestDecision
  /** The data the decision was taken on (for the skip log). */
  ruleInput: DigestRuleInput
  /** Empty when not sent, unless built with `force` (mail:preview --force). */
  messages: DigestMessage[]
  summary: string
}

/**
 * Build the daily digest (no sending): relevant opportunities as full cards,
 * then "Próximos cierres", "Resultados", "Gestiones que vencen" and niches.
 * One message per recipient (each with its own one-click unsubscribe token).
 * Shared by sendDigest and `npm run mail:preview`.
 */
export async function prepareDigest(
  savedOpportunities: Opportunity[],
  company: CompanyConfig,
  runId: string,
  niches: NicheDigestItem[] = [],
  now: Date = new Date(),
  // Build the messages even when the digest would not be sent (mail:preview --force).
  options: { force?: boolean } = {}
): Promise<PreparedDigest> {
  // Only still-open opportunities count and show as relevant: an expired (closing
  // already passed at send time) or discarded/archived tender must never appear
  // in the email nor be counted. Unknown closing date → treated as open.
  // A call the user added by hand (OPP-MANUAL) is never "Relevante para postular":
  // they already know it. It still shows in "Próximos cierres" and "Resultados".
  // A missing organismo is taken from global_tenders / the raw feed (display only).
  const relevant = await withFallbackBuyers(
    savedOpportunities.filter((o) => o.source !== 'manual' && isOpportunityStillOpen(o, now))
  )
  const relevantDropped = savedOpportunities.length - relevant.length
  if (relevantDropped > 0) {
    console.log(`[CRIBAL][EMAIL] descartadas_en_digest=${relevantDropped} (run ${runId})`)
  }

  // "Próximos cierres": open calls closing from TOMORROW through the 3rd
  // business day (today's closings go in the 09:00 "Cierran hoy" e-mail).
  // An opportunity already shown as relevant is not repeated.
  const shownIds = new Set(relevant.map((o) => o.id))
  const urgentOpportunities = await withFallbackBuyers(
    upcomingClosings(await getUrgentOpportunities(company.id, now), shownIds, now)
  )
  // "Gestiones que vencen" of the calls being worked on (trusted dates, not marked).
  const gestiones = dueGestiones(await loadGestionSources(company.id), 'next', now)
  // "Resultados": opening records and adjudications found since the company's last digest.
  const results = await loadDigestResults(company.id, await lastDigestAt(company.id, now)).catch((error: unknown) => {
    console.error(`[CRIBAL][EMAIL] Resultados del resumen de ${company.companyName}: ${error instanceof Error ? error.message : String(error)}`)
    return [] as DigestResult[]
  })

  // Rule B: sent only for a new relevant opportunity, a closing within 2
  // business days or a new result; every section is still shown when it goes.
  // With "Enviar el resumen diario aunque no haya nada urgente" on, any content sends it.
  const ruleInput: DigestRuleInput = {
    relevant: relevant.length,
    niches: niches.length,
    gestiones: gestiones.length,
    results: results.length,
    closings: urgentOpportunities.flatMap((o) => (o.closingDate ? [o.closingDate] : [])),
    now,
    alwaysOn: company.emailOnlyWhenRelevant === false,
  }
  const decision = shouldSendDigest(ruleInput)
  if (!decision.send && !options.force) return { decision, ruleInput, messages: [], summary: '' }

  const counts: DigestCounts = {
    relevant: relevant.length,
    closings: urgentOpportunities.length,
    gestiones: gestiones.length,
    results: results.length,
  }
  const subject = buildSubject(company.companyName, counts)

  // Item names for the pedido titles (same grouping as the lists), loaded once
  // for every opportunity we render: relevant + urgent. Deduped by id.
  const renderable = new Map<string, Opportunity>()
  for (const opp of [...relevant, ...urgentOpportunities]) renderable.set(opp.id, opp)
  const itemNames = await loadPedidoItemNames([...renderable.values()])

  // One message per recipient so each carries a one-click unsubscribe token
  // scoped to THAT address. A single multi-recipient send would share one token,
  // and a mailbox provider's one-click POST could then remove the wrong person.
  const messages: DigestMessage[] = company.notificationEmails.map((recipient) => {
    const unsubTarget: UnsubscribeTarget = { t: 'digest', companyId: company.id, email: recipient }
    const renderOptions = { itemNames, now, unsubscribeUrl: unsubscribeUrl(unsubTarget), gestiones, results }
    const args = [relevant, urgentOpportunities, niches, company, longDate(now), renderOptions] as const
    return {
      recipient,
      subject,
      html: buildDigestHtml(...args),
      text: buildDigestText(...args),
      headers: unsubscribeHeaders(unsubTarget),
    }
  })
  return {
    decision,
    ruleInput,
    messages,
    summary: [
      plural(relevant.length, 'relevante', 'relevantes'),
      plural(urgentOpportunities.length, 'cierre próximo', 'cierres próximos'),
      plural(gestiones.length, 'gestión', 'gestiones'),
      plural(results.length, 'resultado', 'resultados'),
    ].join(', '),
  }
}

/** Send the daily digest (at most once per recipient, company and day). */
export async function sendDigest(
  savedOpportunities: Opportunity[],
  company: CompanyConfig,
  runId: string,
  niches: NicheDigestItem[] = [],
  log: SendLog = dbSendLog
): Promise<void> {
  const now = new Date()
  const digest = await prepareDigest(savedOpportunities, company, runId, niches, now)
  if (!digest.decision.send) {
    // Nothing actionable: no e-mail and no email_sends row.
    console.log(digestSkipLogLine(company.id, digest.ruleInput))
    return
  }
  console.log(digestSendLogLine(company.id, digest.decision))
  for (const m of digest.messages) {
    // Never twice the same day to the same recipient for this company (restarts, manual runs).
    const result = await sendOnce(log, { recipient: m.recipient, kind: `DIGEST:${company.id}`, day: montevideoDay(now) }, async () => {
      await getResend().emails.send({
        from: getEmailFrom(),
        to: m.recipient,
        subject: m.subject,
        html: m.html,
        text: m.text,
        replyTo: getEmailReplyTo(),
        headers: m.headers,
      })
    })
    if (result === 'duplicate') console.log(`[CRIBAL][EMAIL] Resumen de ${company.companyName} ya enviado hoy a ${m.recipient} — se omite`)
  }
  console.log(`[CRIBAL][EMAIL] Email enviado a ${company.notificationEmails.join(', ')} — ${digest.summary}`)
}
