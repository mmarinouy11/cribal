import { Resend } from 'resend'
import { OpportunityStatus, type CompanyConfig, type NicheCategory, type Opportunity } from '@prisma/client'
import type { NormalizedTender } from '../pipeline/normalizer'
import { prisma } from '../db/prisma'
import { getUrgentOpportunities, getBusinessDaysUntilClosing } from '../pipeline/urgency'
import { NICHE_CATEGORY_LABELS } from '../niches/labels'
import { categoryLabel } from '../categories'
import { startOfToday, addDays, isClosingInPast } from '../dates'
import { formatDateTime, formatRelativeTime } from '../format'
import {
  APP_URL,
  emailShell,
  escapeHtml,
  longDate,
  renderFooter,
  renderHeader,
  scoreBadgeColors,
  shortDate,
} from './branding'

// Statuses that hide an opportunity from the email (discarded / archived / not a
// fit), so it is neither shown nor counted as relevant.
const HIDDEN_STATUSES: OpportunityStatus[] = [
  OpportunityStatus.DESCARTADA,
  OpportunityStatus.ARCHIVADA,
  OpportunityStatus.NO_FIT,
]

/**
 * Still worth showing in the digest: not discarded/archived/not-a-fit, and not
 * already closed at `now`. Exported so the pipeline counts relevance with the
 * exact same criterion as the email. Takes only the fields it needs, so a partial
 * DB selection (status + closingDate) can be passed directly.
 */
export function isOpportunityStillOpen(
  opp: Pick<Opportunity, 'status' | 'closingDate'>,
  now: Date
): boolean {
  if (HIDDEN_STATUSES.includes(opp.status)) return false
  return opp.closingDate === null || !isClosingInPast(opp.closingDate, now)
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

// Statuses that mean the user is working/preparing an opportunity (interest or
// preparation) — the ones a closing reminder is relevant for. NUEVA and the
// discarded/archived states are excluded on purpose.
const WORKING_STATUSES: OpportunityStatus[] = [
  OpportunityStatus.REVISANDO,
  OpportunityStatus.RELEVANTE,
  OpportunityStatus.CONTACTADA,
  OpportunityStatus.OFERTADA,
]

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
      status: { in: WORKING_STATUSES },
      closingDate: { gte: startOfToday(), lte: addDays(new Date(), 6) },
    },
  })
  const now = new Date()
  const due: DueReminder[] = []
  for (const opp of opps) {
    if (!opp.closingDate) continue
    // Never remind about an opportunity that already closed (closingDate earlier
    // today is still >= startOfToday but is in the past at send time).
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

function renderUrgentItem(opp: Opportunity): string {
  const businessDays = opp.closingDate ? getBusinessDaysUntilClosing(opp.closingDate) : 0
  const closing = opp.closingDate ? escapeHtml(formatDateTime(opp.closingDate)) : ''
  const organismo = opp.organismo ? escapeHtml(opp.organismo) : '—'
  const link = `${APP_URL}/oportunidades/${opp.id}?tab=detalle`
  return `
      <a href="${link}" target="_blank" style="font-size:15px;font-weight:700;color:#0c1e3c;text-decoration:none;">${escapeHtml(opp.title)}</a>
      <div style="font-size:13px;font-weight:700;color:#dc2626;margin-top:4px;">CIERRA EN ${businessDays} DÍA${businessDays === 1 ? '' : 'S'} HÁBIL${businessDays === 1 ? '' : 'ES'}</div>
      <div style="font-size:12px;color:#64748b;margin-top:2px;">${organismo} · ${closing} · Score ${opp.score}</div>
      <div style="margin-top:6px;"><a href="${link}" target="_blank" style="font-size:13px;font-weight:600;color:#06b6d4;text-decoration:none;">Ver oportunidad →</a></div>`
}

function renderUrgentSection(urgent: Opportunity[]): string {
  if (urgent.length === 0) return ''
  const items = urgent
    .map(renderUrgentItem)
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

function renderRelevantCard(opp: Opportunity): string {
  const badge = scoreBadgeColors(opp.score)
  const categoryText = categoryLabel(opp.category)
  const category = categoryText ? escapeHtml(categoryText) : ''
  const summary = opp.summary ? escapeHtml(opp.summary) : ''
  const play = opp.recommendedPlay ? escapeHtml(opp.recommendedPlay) : ''
  const organismo = opp.organismo ? escapeHtml(opp.organismo) : ''
  return `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-bottom:16px;">
        <tr>
          <td style="border:1px solid #e0f2fe;border-radius:8px;padding:16px;background:#ffffff;">
            <span style="display:inline-block;font-weight:700;font-size:13px;padding:3px 10px;border-radius:9999px;color:${badge.color};background:${badge.background};">Score ${opp.score}</span>
            ${
              category
                ? `<span style="display:inline-block;margin-left:6px;font-size:12px;padding:3px 10px;border-radius:9999px;color:#0e7490;background:#e0f2fe;">${category}</span>`
                : ''
            }
            <div style="font-size:16px;font-weight:600;color:#0c1e3c;margin-top:10px;">${escapeHtml(opp.title)}</div>
            ${organismo ? `<div style="font-size:13px;color:#64748b;margin-top:4px;">${organismo}</div>` : ''}
            ${summary ? `<div style="font-size:14px;color:#0c1e3c;margin-top:8px;">${summary}</div>` : ''}
            ${
              play
                ? `<div style="font-size:14px;color:#0c1e3c;margin-top:8px;"><strong>Ángulo comercial:</strong> ${play}</div>`
                : ''
            }
            <div style="margin-top:14px;">
              <a href="${escapeHtml(opp.url)}" target="_blank" style="display:inline-block;font-size:14px;font-weight:600;color:#ffffff;background:#0c1e3c;padding:9px 16px;border-radius:6px;text-decoration:none;">Ver licitación →</a>
            </div>
          </td>
        </tr>
      </table>`
}

function renderRelevantSection(relevant: Opportunity[]): string {
  if (relevant.length === 0) {
    // No empty block — just one explanatory line.
    return `<div style="font-size:14px;color:#64748b;margin-bottom:8px;">Sin oportunidades relevantes hoy. Abajo, los llamados nuevos del período.</div>`
  }
  return `
      <div style="font-size:18px;font-weight:700;color:#0c1e3c;margin:0 0 16px 0;">Relevantes para postular (${relevant.length})</div>
      ${relevant.map(renderRelevantCard).join('')}`
}

function renderOtherItem(tender: NormalizedTender): string {
  const description = tender.description ? escapeHtml(tender.description.slice(0, 100)) : ''
  const organismo = tender.organismo ? escapeHtml(tender.organismo) : ''
  return `
      <div style="padding:10px 0;border-top:1px solid #e0f2fe;">
        <a href="${escapeHtml(tender.url)}" target="_blank" style="font-size:14px;font-weight:600;color:#0c1e3c;text-decoration:none;">${escapeHtml(tender.title)}</a>
        ${description ? `<div style="font-size:13px;color:#64748b;margin-top:2px;">${description}</div>` : ''}
        ${organismo ? `<div style="font-size:12px;color:#94a3b8;margin-top:2px;">${organismo}</div>` : ''}
      </div>`
}

function renderOtherSection(others: NormalizedTender[]): string {
  const heading = `<div style="font-size:18px;font-weight:700;color:#0c1e3c;margin:24px 0 8px 0;">Otros llamados nuevos (${others.length})</div>`
  if (others.length === 0) {
    return `${heading}<div style="font-size:14px;color:#64748b;">No hay otros llamados nuevos hoy.</div>`
  }
  const shown = others.slice(0, MAX_OTHER_TENDERS)
  const rest = others.length - shown.length
  const more =
    rest > 0
      ? `<div style="padding-top:12px;"><a href="${APP_URL}/oportunidades" target="_blank" style="font-size:13px;font-weight:600;color:#06b6d4;text-decoration:none;">y ${rest} llamado${rest === 1 ? '' : 's'} más — ver todos en Cribal →</a></div>`
      : ''
  return `${heading}${shown.map(renderOtherItem).join('')}${more}`
}

function nicheCategoryLabel(category: NicheCategory): string {
  return NICHE_CATEGORY_LABELS[category]
}

function renderNicheItem(niche: NicheDigestItem): string {
  const link = `${APP_URL}/nichos/${niche.id}`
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

function renderContent(
  relevant: Opportunity[],
  others: NormalizedTender[],
  urgent: Opportunity[],
  niches: NicheDigestItem[]
): string {
  return `
  <tr>
    <td style="background:#ffffff;padding:24px 28px;">
      ${renderUrgentSection(urgent)}
      ${renderRelevantSection(relevant)}
      ${renderOtherSection(others)}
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
  totalFound: number
): string {
  const relevantCount = savedOpportunities.length
  const newToday = relevantCount + otherTenders.length

  return emailShell(`
    ${renderHeader(company.companyName, dateLabel)}
    ${renderStats(totalFound, newToday, relevantCount)}
    ${renderContent(savedOpportunities, otherTenders, urgentOpportunities, niches)}
    ${renderFooter()}
  `)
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
  const savedRows =
    candidateIds.length > 0
      ? await prisma.opportunity.findMany({
          where: { companyId: company.id, opportunityId: { in: candidateIds } },
          select: { opportunityId: true, status: true, closingDate: true },
        })
      : []
  const savedStatusMap = new Map<string, DigestOpportunityStatus>(
    savedRows.map((r) => [r.opportunityId, r])
  )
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

  const html = buildDigestHtml(
    relevant,
    otherTenders,
    urgentOpportunities,
    niches,
    company,
    longDate(now),
    newCount
  )

  const from = process.env.EMAIL_FROM ?? 'onboarding@resend.dev'

  await getResend().emails.send({
    from,
    to: company.notificationEmails,
    subject,
    html,
  })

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
