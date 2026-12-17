import { Resend } from 'resend'
import { OpportunityStatus, type Opportunity } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { addCivilDays, isClosingInPast, montevideoToday } from '@/lib/dates'
import { closingColor, closingLabel } from '@/lib/closing-label'
import { truncateAtWord } from '@/lib/format'
import { plural } from '@/lib/text/plural'
import { opportunityPedido, opportunityShortRef } from '@/lib/opportunities/opportunity-labels'
import { loadPedidoItemNames } from '@/lib/opportunities/pedido-items'
import { hasAccessHolders } from '@/lib/pipeline/access-holders'
import { getAccessLevel } from '@/lib/subscriptions/rules'
import { isClosingToday } from '@/lib/urgency-utils'
import { getSiteUrl } from '@/lib/site-url'
import { emailShell, escapeHtml, longDate, renderFooter, renderHeader } from './branding'
import { getEmailFrom, getEmailReplyTo } from './sender'
import { unsubscribeHeaders, unsubscribeUrl, type UnsubscribeTarget } from './unsubscribe'
import { dueGestiones, dueLabel, type GestionItem } from './gestiones'
import { loadGestionSources, WORKING_STATUSES } from './gestiones-load'
import { dbSendLog, montevideoDay, sendOnce, type SendKey, type SendLog } from './send-log'
import { actaNoticeKey, loadActaNotices, type ActaNotice } from '@/lib/award-followup/notices'
import { withFallbackBuyers } from '@/lib/opportunities/buyer'

// The 09:00 "Cierran hoy" e-mail (replaces the loose per-call alerts): ONE
// e-mail per recipient with every call of the companies they receive that is
// being worked on (PROCESANDO / PENDIENTE_RESPUESTA), closes TODAY and has not
// closed yet, plus the trusted gestiones due today. Monday to Friday; on a
// weekend only when something closes that day. Nothing → no e-mail. A
// recipient of several companies gets one e-mail grouped by company. Never
// twice the same day (email_sends).

export const MORNING_KIND = 'MORNING'

/** A call closing today, as the e-mail shows it. */
export interface MorningClosing {
  opportunityId: string
  pedido: string
  ref: string
  closingAt: Date
  arceUrl: string
}

/** One company's part of the morning, before grouping by recipient. */
export interface MorningCompany {
  id: string
  name: string
  recipients: readonly string[]
  closings: MorningClosing[]
  gestiones: GestionItem[]
  /** MKT3a: bids missing from their opening record (business days only; once per recipient). */
  actaNotices?: ActaNotice[]
}

/** What one recipient receives. */
export interface MorningBatch {
  recipient: string
  sections: {
    companyId: string
    companyName: string
    closings: MorningClosing[]
    gestiones: GestionItem[]
    actaNotices: ActaNotice[]
  }[]
}

function isWeekend(now: Date): boolean {
  const wd = montevideoToday(now).getUTCDay()
  return wd === 0 || wd === 6
}

/**
 * Group the companies' closings / gestiones by recipient (case-insensitive),
 * keeping only what still closes today; drop empty batches and, on a weekend,
 * batches without a closing. Pure.
 */
export function buildMorningBatches(companies: readonly MorningCompany[], now: Date): MorningBatch[] {
  const weekend = isWeekend(now)
  const byRecipient = new Map<string, MorningBatch>()
  for (const company of companies) {
    const closings = company.closings
      .filter((c) => isClosingToday(c.closingAt, now) && !isClosingInPast(c.closingAt, now))
      .sort((a, b) => a.closingAt.getTime() - b.closingAt.getTime())
    const gestiones = company.gestiones
    // The opening-record notice goes on the next business day.
    const actaNotices = weekend ? [] : (company.actaNotices ?? [])
    if (closings.length === 0 && gestiones.length === 0 && actaNotices.length === 0) continue
    for (const raw of new Set(company.recipients.map((r) => r.trim().toLowerCase()).filter(Boolean))) {
      const batch = byRecipient.get(raw) ?? { recipient: raw, sections: [] }
      batch.sections.push({ companyId: company.id, companyName: company.name, closings, gestiones, actaNotices })
      byRecipient.set(raw, batch)
    }
  }
  return [...byRecipient.values()].filter((b) => morningBatchHasContent(b, weekend))
}

function morningBatchHasContent(b: MorningBatch, weekend: boolean): boolean {
  const closings = b.sections.reduce((n, s) => n + s.closings.length, 0)
  if (weekend) return closings > 0
  return closings + b.sections.reduce((n, s) => n + s.gestiones.length + s.actaNotices.length, 0) > 0
}

/**
 * Keep only the opening-record notices not sent before to this recipient
 * (claimed in the send log, once ever per recipient and opportunity). Returns
 * the batch to send (or null when nothing is left) and the claimed keys, to
 * release if the e-mail is not sent.
 */
export async function claimActaNotices(
  batch: MorningBatch,
  log: SendLog,
  now: Date
): Promise<{ batch: MorningBatch | null; claimed: SendKey[] }> {
  const claimed: SendKey[] = []
  const sections: MorningBatch['sections'] = []
  for (const section of batch.sections) {
    const kept: ActaNotice[] = []
    for (const notice of section.actaNotices) {
      const key = actaNoticeKey(batch.recipient, notice.opportunityId)
      if (await log.claim(key)) {
        claimed.push(key)
        kept.push(notice)
      }
    }
    sections.push({ ...section, actaNotices: kept })
  }
  const next = { ...batch, sections: sections.filter((s) => s.closings.length + s.gestiones.length + s.actaNotices.length > 0) }
  return { batch: next.sections.length > 0 && morningBatchHasContent(next, isWeekend(now)) ? next : null, claimed }
}

/**
 * "Cribal · Visuar Uruguay — Cierran hoy: 2 llamados" (the call's name when it
 * is one; "Vence hoy: N gestiones" when only gestiones; the companies counted
 * when the recipient gets several).
 */
export function buildMorningSubject(batch: MorningBatch): string {
  const who = batch.sections.length === 1 ? batch.sections[0].companyName : `${batch.sections.length} empresas`
  const closings = batch.sections.flatMap((s) => s.closings)
  const gestiones = batch.sections.reduce((n, s) => n + s.gestiones.length, 0)
  let what: string
  const notices = batch.sections.reduce((n, s) => n + s.actaNotices.length, 0)
  if (closings.length === 1) what = `Cierra hoy: ${truncateAtWord(closings[0].pedido, 70)}`
  else if (closings.length > 1) what = `Cierran hoy: ${plural(closings.length, 'llamado', 'llamados')}`
  else if (gestiones > 0) what = `Vence hoy: ${plural(gestiones, 'gestión', 'gestiones')}`
  else what = notices === 1 ? 'Tu empresa no figura en un acta de apertura' : `Tu empresa no figura en ${notices} actas de apertura`
  if (closings.length > 0 && gestiones > 0) what += ` · ${plural(gestiones, 'gestión', 'gestiones')}`
  return `Cribal · ${who} — ${what}`
}

/** "Cierran hoy", or "Avisos" when the e-mail only carries opening-record notices. */
function morningHeading(batch: MorningBatch): string {
  const onlyNotices = batch.sections.every((s) => s.closings.length === 0 && s.gestiones.length === 0)
  return onlyNotices ? 'Avisos' : 'Cierran hoy'
}

const ficha = (id: string, tab = 'detalle') => `${getSiteUrl()}/oportunidades/${id}?tab=${tab}`

/** The e-mail's unsubscribe target: the company, or every company of a consolidated e-mail. */
export function morningUnsubscribeTarget(batch: MorningBatch): UnsubscribeTarget {
  return batch.sections.length === 1
    ? { t: 'digest', companyId: batch.sections[0].companyId, email: batch.recipient }
    : { t: 'digests', companyIds: batch.sections.map((s) => s.companyId), email: batch.recipient }
}

export function buildMorningHtml(batch: MorningBatch, now: Date, unsubscribe?: string): string {
  const multi = batch.sections.length > 1
  const body = batch.sections
    .map((s) => {
      const closings = s.closings
        .map(
          (c) => `
          <div style="padding:12px 0;border-top:1px solid #e0f2fe;">
            <a href="${ficha(c.opportunityId)}" target="_blank" style="font-size:15px;font-weight:700;color:#0c1e3c;text-decoration:none;">${escapeHtml(c.pedido)}</a>
            <div style="font-size:13px;font-weight:700;color:${closingColor(c.closingAt, now)};margin-top:4px;">${escapeHtml(closingLabel(c.closingAt, now))}</div>
            <div style="font-size:12px;color:#64748b;margin-top:2px;">${escapeHtml(c.ref)}</div>
            <div style="margin-top:8px;"><a href="${ficha(c.opportunityId, 'propuesta')}" target="_blank" style="display:inline-block;font-size:14px;font-weight:600;color:#ffffff;background:#0c1e3c;padding:8px 14px;border-radius:6px;text-decoration:none;">Ver propuesta →</a>
            <a href="${escapeHtml(c.arceUrl)}" target="_blank" style="margin-left:10px;font-size:12px;color:#64748b;text-decoration:underline;">Ver en ARCE</a></div>
          </div>`
        )
        .join('')
      const gestiones = s.gestiones
        .map(
          (g) => `
          <div style="padding:8px 0;border-top:1px solid #e0f2fe;font-size:14px;color:#0c1e3c;">
            ${g.exclusionary ? '<span style="display:inline-block;font-size:11px;font-weight:700;color:#b91c1c;background:#fee2e2;padding:2px 6px;border-radius:4px;margin-right:6px;">Excluyente</span>' : ''}<a href="${ficha(g.opportunityId, 'propuesta')}" target="_blank" style="color:#0c1e3c;text-decoration:none;">${escapeHtml(`${g.title} · ${dueLabel(g.dueAt, now)} · ${g.ref}`)}</a>
          </div>`
        )
        .join('')
      const notices = s.actaNotices
        .map(
          (n) => `
          <div style="padding:10px 12px;margin-top:8px;border-radius:6px;background:#fffbeb;font-size:14px;color:#92400e;">
            <a href="${ficha(n.opportunityId)}" target="_blank" style="font-weight:700;color:#92400e;text-decoration:none;">${escapeHtml(n.ref)}</a>
            <div style="margin-top:4px;">${escapeHtml(n.text)}</div>
          </div>`
        )
        .join('')
      return `
      ${multi ? `<div style="font-size:13px;font-weight:700;letter-spacing:0.4px;color:#64748b;margin:20px 0 4px;text-transform:uppercase;">${escapeHtml(s.companyName)}</div>` : ''}
      ${s.actaNotices.length ? `<div style="font-size:18px;font-weight:700;color:#0c1e3c;margin:8px 0;">Revisá tu oferta</div>${notices}` : ''}
      ${s.closings.length ? `<div style="font-size:18px;font-weight:700;color:#0c1e3c;margin:8px 0;">Cierran hoy (${s.closings.length})</div>${closings}` : ''}
      ${s.gestiones.length ? `<div style="font-size:18px;font-weight:700;color:#0c1e3c;margin:20px 0 8px;">Gestiones que vencen hoy (${s.gestiones.length})</div>${gestiones}` : ''}`
    })
    .join('')
  const footerNote = unsubscribe
    ? `<a href="${unsubscribe}" target="_blank" style="color:#7dd3fc;text-decoration:underline;">Cambiar mis notificaciones</a>`
    : undefined
  return emailShell(`
    ${renderHeader(multi ? 'Tus empresas' : batch.sections[0].companyName, `${morningHeading(batch)} · ${longDate(now)}`)}
    <tr><td style="background:#ffffff;padding:24px 28px;">${body}</td></tr>
    ${renderFooter(footerNote)}
  `)
}

export function buildMorningText(batch: MorningBatch, now: Date, unsubscribe?: string): string {
  const multi = batch.sections.length > 1
  const blocks: string[][] = [[`Cribal — ${multi ? 'Tus empresas' : batch.sections[0].companyName}`, `${morningHeading(batch)} · ${longDate(now)}`]]
  for (const s of batch.sections) {
    const lines: string[] = multi ? [s.companyName.toUpperCase()] : []
    if (s.actaNotices.length) {
      lines.push('REVISÁ TU OFERTA')
      for (const n of s.actaNotices) {
        lines.push(`- ${n.ref}: ${n.text}`)
        lines.push(`  ${ficha(n.opportunityId)}`)
      }
    }
    if (s.closings.length) {
      lines.push(`CIERRAN HOY (${s.closings.length})`)
      for (const c of s.closings) {
        lines.push(`- ${c.pedido} — ${closingLabel(c.closingAt, now)}`)
        lines.push(`  ${c.ref}`)
        lines.push(`  Ver propuesta: ${ficha(c.opportunityId, 'propuesta')}`)
        lines.push(`  Ver en ARCE: ${c.arceUrl}`)
      }
    }
    if (s.gestiones.length) {
      lines.push(`GESTIONES QUE VENCEN HOY (${s.gestiones.length})`)
      for (const g of s.gestiones) {
        lines.push(`- ${g.exclusionary ? '[Excluyente] ' : ''}${g.title} · ${dueLabel(g.dueAt, now)} · ${g.ref}`)
        lines.push(`  ${ficha(g.opportunityId, 'propuesta')}`)
      }
    }
    blocks.push(lines)
  }
  blocks.push(['—', `Abrir Cribal: ${getSiteUrl()}/tablero`])
  if (unsubscribe) blocks.push([`Para cambiar tus notificaciones: ${unsubscribe}`])
  return blocks
    .filter((b) => b.length > 0)
    .map((b) => b.join('\n'))
    .join('\n\n')
}

// --- Loading and sending --------------------------------------------------------

/** The companies whose e-mails go out (same rule as the criba: reachable, not read-only). */
export async function morningCompanies(now: Date, onlyCompanyId?: string): Promise<MorningCompany[]> {
  const companies = await prisma.companyConfig.findMany({
    where: { isActive: true, ...(onlyCompanyId ? { id: onlyCompanyId } : {}) },
    include: {
      _count: { select: { users: true, accesses: true } },
      organization: {
        select: { _count: { select: { memberships: true } }, subscription: { select: { status: true, trialEndsAt: true } } },
      },
    },
  })
  const today = montevideoToday(now)
  const out: MorningCompany[] = []
  for (const company of companies) {
    if (company.notificationEmails.length === 0) continue
    const reachable = hasAccessHolders({
      directUsers: company._count.users,
      orgMemberships: company.organization?._count.memberships ?? 0,
      companyAccesses: company._count.accesses,
    })
    if (!reachable || getAccessLevel(company.organization?.subscription ?? null, now) === 'READ_ONLY') continue
    // Worked calls, plus the ones the user added by hand (OPP-MANUAL) while still NUEVA.
    const followed: Opportunity[] = await prisma.opportunity.findMany({
      where: {
        companyId: company.id,
        source: { not: 'onboarding' },
        OR: [{ status: { in: WORKING_STATUSES } }, { source: 'manual', status: OpportunityStatus.NUEVA }],
      },
    })
    const working = followed.filter((o) => WORKING_STATUSES.includes(o.status))
    // A missing organismo is taken from global_tenders / the raw feed (display only).
    const todays = await withFallbackBuyers(
      followed.filter((o) => o.closingDate !== null && o.closingDate >= today && o.closingDate < addCivilDays(today, 1))
    )
    const itemNames = await loadPedidoItemNames(todays)
    out.push({
      id: company.id,
      name: company.companyName,
      recipients: company.notificationEmails,
      closings: todays.map((o) => ({
        opportunityId: o.id,
        pedido: opportunityPedido(o, itemNames.get(o.id)).text,
        ref: opportunityShortRef(o),
        closingAt: o.closingDate as Date,
        arceUrl: o.url,
      })),
      gestiones: dueGestiones(await loadGestionSources(company.id, working), 'today', now),
      actaNotices: await loadActaNotices(company.id, now),
    })
  }
  return out
}

let cachedResend: Resend | null = null
function getResend(): Resend {
  if (!cachedResend) cachedResend = new Resend(process.env.RESEND_API_KEY)
  return cachedResend
}

/** The 09:00 job. Never throws. */
export async function runMorningEmails(now: Date = new Date(), log: SendLog = dbSendLog): Promise<void> {
  try {
    const batches = buildMorningBatches(await morningCompanies(now), now)
    const day = montevideoDay(now)
    let sent = 0
    let duplicates = 0
    for (const candidate of batches) {
      // Opening-record notices go once per recipient and opportunity.
      const { batch, claimed } = await claimActaNotices(candidate, log, now)
      const releaseNotices = () => Promise.all(claimed.map((k) => log.release(k).catch(() => undefined)))
      if (!batch) continue
      const target = morningUnsubscribeTarget(batch)
      const url = unsubscribeUrl(target)
      try {
        const result = await sendOnce(log, { recipient: batch.recipient, kind: MORNING_KIND, day }, async () => {
          await getResend().emails.send({
            from: getEmailFrom(),
            to: batch.recipient,
            subject: buildMorningSubject(batch),
            html: buildMorningHtml(batch, now, url),
            text: buildMorningText(batch, now, url),
            replyTo: getEmailReplyTo(),
            headers: unsubscribeHeaders(target),
          })
        })
        if (result === 'sent') sent++
        else {
          duplicates++
          await releaseNotices()
        }
      } catch (error) {
        await releaseNotices()
        const message = error instanceof Error ? error.message : String(error)
        console.error(`[CRIBAL][EMAIL] Mail de la mañana a ${batch.recipient} falló: ${message}`)
      }
    }
    console.log(`[CRIBAL][EMAIL] Mail de la mañana: ${sent} enviado(s), ${duplicates} ya enviado(s) hoy, ${batches.length} destinatario(s) con algo para hoy`)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[CRIBAL][EMAIL] Error en el mail de la mañana: ${message}`)
  }
}
