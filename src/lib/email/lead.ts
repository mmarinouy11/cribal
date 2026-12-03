import { Resend } from 'resend'
import { LeadKind } from '@prisma/client'
import { emailShell, escapeHtml, renderFooter, renderHeader } from './branding'
import { getSiteUrl } from '@/lib/site-url'
import { getEmailFrom, getEmailReplyTo } from './sender'
import { unsubscribeHeaders, unsubscribeUrl, type UnsubscribeTarget } from './unsubscribe'

// Transactional emails for landing leads. Sending must never lose a stored lead,
// so callers wrap these in try/catch and ignore failures.

let cachedResend: Resend | null = null

function getResend(): Resend {
  if (!cachedResend) cachedResend = new Resend(process.env.RESEND_API_KEY)
  return cachedResend
}

const CONFIRMATION_COPY: Record<
  LeadKind,
  { subject: string; heading: string; paragraphs: string[] }
> = {
  NICHOS_NEWSLETTER: {
    subject: 'Cribal · Te suscribiste al Boletín de Nichos',
    heading: 'Listo, estás suscripto',
    paragraphs: [
      'Cada semana te mandamos los nichos de tu rubro: licitaciones del Estado uruguayo que quedaron desiertas o con todas las ofertas rechazadas, es decir demanda real que nadie llegó a cubrir.',
      'Vas a recibir un email por semana, sin spam. Podés conocer más y registrar tu empresa en cribal.uy.',
      'Si en algún momento no lo querés más, te podés dar de baja con un clic desde el pie de cada email, o simplemente respondé a este correo y lo hacemos nosotros.',
    ],
  },
  CONTACT: {
    subject: 'Cribal · Recibimos tu mensaje',
    heading: 'Recibimos tu mensaje',
    paragraphs: [
      'Gracias por escribirnos. Un integrante del equipo te va a responder por este mismo email dentro de las próximas 24 a 48 horas hábiles.',
      'Mientras tanto, podés conocer más sobre cómo Cribal detecta oportunidades de compras estatales en cribal.uy.',
    ],
  },
}

/** Plain-text confirmation, from the same copy as the HTML. */
export function buildLeadConfirmationText(kind: LeadKind, email?: string): string {
  const copy = CONFIRMATION_COPY[kind]
  const lines = [copy.heading, '', ...copy.paragraphs, '', `Abrir Cribal: ${getSiteUrl()}`]
  if (kind === LeadKind.NICHOS_NEWSLETTER && email) {
    lines.push('', `Darte de baja: ${unsubscribeUrl({ t: 'newsletter', email })}`)
  }
  return lines.join('\n')
}

/** Short Spanish confirmation to the lead. */
export async function sendLeadConfirmation(kind: LeadKind, email: string): Promise<void> {
  const copy = CONFIRMATION_COPY[kind]
  const paragraphs = copy.paragraphs
    .map(
      (p) =>
        `<p style="margin:0 0 12px 0;font-size:14px;color:#334155;line-height:1.5;">${escapeHtml(p)}</p>`
    )
    .join('')

  // The Boletín de Nichos is bulk mail: give it a one-click unsubscribe (body
  // link + List-Unsubscribe headers). The contact reply is transactional.
  const isNewsletter = kind === LeadKind.NICHOS_NEWSLETTER
  const target: UnsubscribeTarget = { t: 'newsletter', email }
  const footerNote = isNewsletter
    ? `<a href="${escapeHtml(unsubscribeUrl(target))}" target="_blank" style="color:${'#7dd3fc'};text-decoration:underline;">Darme de baja del Boletín de Nichos</a>`
    : undefined

  const html = emailShell(`
    ${renderHeader(copy.heading)}
    <tr>
      <td style="background:#ffffff;padding:24px 28px;">
        ${paragraphs}
        <p style="margin:4px 0 0;"><a href="${getSiteUrl()}" target="_blank" style="font-size:14px;font-weight:600;color:#06b6d4;text-decoration:none;">Abrir Cribal →</a></p>
      </td>
    </tr>
    ${renderFooter(footerNote)}
  `)
  await getResend().emails.send({
    from: getEmailFrom(),
    to: email,
    subject: copy.subject,
    html,
    text: buildLeadConfirmationText(kind, email),
    replyTo: getEmailReplyTo(),
    ...(isNewsletter ? { headers: unsubscribeHeaders(target) } : {}),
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
