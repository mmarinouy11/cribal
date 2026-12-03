import { Resend } from 'resend'
import { LeadKind } from '@prisma/client'
import { emailShell, escapeHtml, renderFooter, renderHeader } from './branding'
import { getSiteUrl } from '@/lib/site-url'
import { getEmailFrom, getEmailReplyTo } from './sender'

// Transactional emails for landing leads. Sending must never lose a stored lead,
// so callers wrap these in try/catch and ignore failures.

let cachedResend: Resend | null = null

function getResend(): Resend {
  if (!cachedResend) cachedResend = new Resend(process.env.RESEND_API_KEY)
  return cachedResend
}

const CONFIRMATION_COPY: Record<LeadKind, { subject: string; heading: string; body: string }> = {
  NICHOS_NEWSLETTER: {
    subject: 'Cribal · Te suscribiste al Boletín de Nichos',
    heading: 'Listo, estás suscripto',
    body: 'Te vamos a mandar los nichos de tu rubro: licitaciones que quedaron desiertas o con ofertas rechazadas, o sea demanda del Estado que nadie cubrió. Podés darte de baja cuando quieras.',
  },
  CONTACT: {
    subject: 'Cribal · Recibimos tu mensaje',
    heading: 'Recibimos tu mensaje',
    body: 'Gracias por escribirnos. Te vamos a responder por este mismo email a la brevedad.',
  },
}

/** Plain-text confirmation, from the same copy as the HTML. */
export function buildLeadConfirmationText(kind: LeadKind): string {
  const copy = CONFIRMATION_COPY[kind]
  return [copy.heading, '', copy.body, '', `Abrir Cribal: ${getSiteUrl()}`].join('\n')
}

/** Short Spanish confirmation to the lead. */
export async function sendLeadConfirmation(kind: LeadKind, email: string): Promise<void> {
  const copy = CONFIRMATION_COPY[kind]
  const html = emailShell(`
    ${renderHeader(copy.heading)}
    <tr>
      <td style="background:#ffffff;padding:24px 28px;">
        <p style="margin:0;font-size:14px;color:#334155;line-height:1.5;">${escapeHtml(copy.body)}</p>
        <p style="margin:16px 0 0;"><a href="${getSiteUrl()}" target="_blank" style="font-size:14px;font-weight:600;color:#06b6d4;text-decoration:none;">Abrir Cribal →</a></p>
      </td>
    </tr>
    ${renderFooter()}
  `)
  await getResend().emails.send({
    from: getEmailFrom(),
    to: email,
    subject: copy.subject,
    html,
    text: buildLeadConfirmationText(kind),
    replyTo: getEmailReplyTo(),
  })
}

/** Internal notification to LEADS_NOTIFY_EMAIL (no-op when unset). */
export async function notifyNewLead(fields: {
  kind: LeadKind
  email: string
  name?: string | null
  organization?: string | null
  rubro?: string | null
  message?: string | null
  interestPlan?: string | null
}): Promise<void> {
  const to = process.env.LEADS_NOTIFY_EMAIL
  if (!to) {
    console.warn('[CRIBAL][LEADS] LEADS_NOTIFY_EMAIL no definido — no se notifica')
    return
  }
  const rows: [string, string | null | undefined][] = [
    ['Tipo', fields.kind],
    ['Email', fields.email],
    ['Nombre', fields.name],
    ['Organización', fields.organization],
    ['Rubro', fields.rubro],
    ['Plan de interés', fields.interestPlan],
    ['Mensaje', fields.message],
  ]
  const visibleRows = rows.filter(([, v]) => v)
  const html = `<h2>Nuevo lead (${escapeHtml(fields.kind)})</h2><ul>${visibleRows
    .map(([k, v]) => `<li><strong>${escapeHtml(k)}:</strong> ${escapeHtml(String(v))}</li>`)
    .join('')}</ul>`
  const text = [
    `Nuevo lead (${fields.kind})`,
    ...visibleRows.map(([k, v]) => `${k}: ${String(v)}`),
  ].join('\n')
  await getResend().emails.send({
    from: getEmailFrom(),
    to,
    subject: `Cribal · Nuevo lead (${fields.kind})`,
    html,
    text,
    replyTo: getEmailReplyTo(),
  })
}
