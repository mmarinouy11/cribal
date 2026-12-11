import { Resend } from 'resend'
import { Prisma } from '@prisma/client'
import { prisma } from '../db/prisma'
import { getEmailFrom, getEmailReplyTo } from './sender'

let cachedResend: Resend | null = null

function getResend(): Resend {
  if (!cachedResend) cachedResend = new Resend(process.env.RESEND_API_KEY)
  return cachedResend
}

/** UTC calendar day, "YYYY-MM-DD". */
function todayKey(): string {
  return new Date().toISOString().slice(0, 10)
}

interface AdminAlert {
  kind: string // dedupe key suffix, so each alert type fires once per day
  title: string
  subject: string
  companiesAffected: number
  errorSummary?: string
}

/**
 * Send one admin alert, at most once per day per kind. The first call of the day
 * claims the day's `AdminAlertLog` row (alertDate = "YYYY-MM-DD:<kind>"); later
 * calls see the unique-key clash and return. When `ADMIN_ALERT_EMAIL` is set an
 * email is sent; otherwise it only logs. The daily guard holds either way.
 */
async function sendAdminAlertOncePerDay(alert: AdminAlert): Promise<void> {
  const day = todayKey()
  const alertDate = `${day}:${alert.kind}`

  try {
    await prisma.adminAlertLog.create({
      data: {
        alertDate,
        companiesAffected: alert.companiesAffected,
        errorSummary: alert.errorSummary ?? null,
      },
    })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      console.log(`[CRIBAL][ADMIN] Aviso "${alert.kind}" ya enviado hoy (${day}) — se omite`)
      return
    }
    throw error
  }

  const detail = alert.errorSummary ?? 'no disponible'
  const logMessage = `[CRIBAL][ADMIN] ${alert.title} — ${alert.companiesAffected} empresa(s) el ${day}. Detalle: ${detail}`

  const to = process.env.ADMIN_ALERT_EMAIL
  if (!to) {
    console.warn(`${logMessage} (ADMIN_ALERT_EMAIL no definido — solo log)`)
    return
  }

  const html = `
    <h2>${alert.title}</h2>
    <ul>
      <li><strong>Fecha:</strong> ${day}</li>
      <li><strong>Empresas afectadas:</strong> ${alert.companiesAffected}</li>
      <li><strong>Detalle:</strong> ${detail}</li>
    </ul>
    <p>Este aviso se envía como máximo una vez por día.</p>`

  const text = [
    alert.title,
    `Fecha: ${day}`,
    `Empresas afectadas: ${alert.companiesAffected}`,
    `Detalle: ${detail}`,
    '',
    'Este aviso se envía como máximo una vez por día.',
  ].join('\n')

  await getResend().emails.send({
    from: getEmailFrom(),
    to,
    subject: alert.subject,
    html,
    text,
    replyTo: getEmailReplyTo(),
  })
  console.log(`${logMessage} — aviso enviado a ${to}`)
}

/** Alert that ARCE is unreachable (every company's feeds are down). */
export async function sendAdminFeedsDownAlert(
  companiesAffected: number,
  errorSummary?: string
): Promise<void> {
  await sendAdminAlertOncePerDay({
    kind: 'feeds_down',
    title: 'ARCE no responde',
    subject: `Cribal · ARCE no responde (${todayKey()})`,
    companiesAffected,
    errorSummary,
  })
}

/** Alert that the Anthropic API has no credit (billing error). */
export async function sendAdminAiBillingAlert(
  companiesAffected: number,
  errorSummary?: string
): Promise<void> {
  await sendAdminAlertOncePerDay({
    kind: 'ai_billing',
    title: 'Servicio de IA sin crédito',
    subject: `Cribal · Servicio de IA sin crédito (${todayKey()})`,
    companiesAffected,
    errorSummary,
  })
}

/** The 6-hour window of an instant, "YYYY-MM-DDTb" (b = 0..3), UTC. */
export function sixHourSlot(now: Date = new Date()): string {
  return `${now.toISOString().slice(0, 10)}T${Math.floor(now.getUTCHours() / 6)}`
}

/**
 * Anthropic has no credit (or rejects the API key): the admin is e-mailed at
 * most once per 6-hour window, whatever part of the app hit it (criba,
 * conditions, market, proposal, chat). The window's AdminAlertLog row is the
 * guard (alertDate = "<slot>:anthropic_credit"), as for the daily alerts.
 */
export async function sendAnthropicCreditAlert(
  context: string,
  failure: { type: string; httpStatus: number | null; message: string },
  now: Date = new Date()
): Promise<void> {
  const slot = sixHourSlot(now)
  const summary = `${context}: ${failure.type} (http ${failure.httpStatus ?? 'n/a'}) — ${failure.message}`.slice(0, 1000)
  try {
    await prisma.adminAlertLog.create({ data: { alertDate: `${slot}:anthropic_credit`, companiesAffected: 0, errorSummary: summary } })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return
    throw error
  }
  const title = failure.type === 'auth' ? 'Anthropic rechaza la clave de la API' : 'Anthropic sin crédito'
  const logMessage = `[CRIBAL][ADMIN] ${title} — ${summary}`
  const to = process.env.ADMIN_ALERT_EMAIL
  if (!to) {
    console.warn(`${logMessage} (ADMIN_ALERT_EMAIL no definido — solo log)`)
    return
  }
  const text = [
    title,
    `Dónde: ${context}`,
    `Detalle: ${failure.message}`,
    '',
    'Mientras tanto las condiciones conservan su versión anterior y no se reintentan solas: cargá crédito (o corregí la clave) y reintentá.',
    'Este aviso se envía como máximo una vez cada 6 horas.',
  ].join('\n')
  const html = `<h2>${title}</h2><ul><li><strong>Dónde:</strong> ${escapeHtml(context)}</li><li><strong>Detalle:</strong> ${escapeHtml(
    failure.message
  )}</li></ul><p>Mientras tanto las condiciones conservan su versión anterior y no se reintentan solas: cargá crédito (o corregí la clave) y reintentá.</p><p>Este aviso se envía como máximo una vez cada 6 horas.</p>`
  await getResend().emails.send({
    from: getEmailFrom(),
    to,
    subject: 'Cribal: sin crédito en Anthropic',
    html,
    text,
    replyTo: getEmailReplyTo(),
  })
  console.log(`${logMessage} — aviso enviado a ${to}`)
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string)
}

/**
 * A free-form admin e-mail sent at most once per `key` (an AdminAlertLog row
 * claims it). Returns whether it was sent now. Only logs without ADMIN_ALERT_EMAIL.
 */
export async function sendAdminMailOnce(key: string, subject: string, lines: readonly string[]): Promise<boolean> {
  try {
    await prisma.adminAlertLog.create({ data: { alertDate: key, companiesAffected: 0, errorSummary: lines.join('\n').slice(0, 1000) } })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return false
    throw error
  }
  const to = process.env.ADMIN_ALERT_EMAIL
  if (!to) {
    console.warn(`[CRIBAL][ADMIN] ${subject} (ADMIN_ALERT_EMAIL no definido — solo log)\n${lines.join('\n')}`)
    return true
  }
  await getResend().emails.send({
    from: getEmailFrom(),
    to,
    subject,
    text: lines.join('\n'),
    html: `<h2>${escapeHtml(subject)}</h2><pre style="font-family:monospace;font-size:13px;white-space:pre-wrap;">${escapeHtml(lines.join('\n'))}</pre>`,
    replyTo: getEmailReplyTo(),
  })
  console.log(`[CRIBAL][ADMIN] ${subject} — aviso enviado a ${to}`)
  return true
}

/** Whether an admin e-mail with this key was already sent. */
export async function adminMailSent(key: string): Promise<boolean> {
  return (await prisma.adminAlertLog.count({ where: { alertDate: key } })) > 0
}
