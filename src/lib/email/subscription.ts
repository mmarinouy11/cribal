import { Resend } from 'resend'
import { emailShell, escapeHtml, renderFooter, renderHeader } from './branding'
import { getEmailFrom, getEmailReplyTo } from './sender'
import { getSiteUrl } from '@/lib/site-url'
import { formatTrialDate } from '@/lib/subscriptions/display'

// Trial lifecycle emails (M5): reminders 7/3/1 days before the trial end and
// the "Tu prueba terminó" notice. Spanish (voseo), HTML + text version, sent to
// the organization's OWNERs; replies go to support. Courtesy accounts (created
// before plans existed) get the same emails with "período de cortesía" wording.

let cachedResend: Resend | null = null
function getResend(): Resend {
  if (!cachedResend) cachedResend = new Resend(process.env.RESEND_API_KEY)
  return cachedResend
}

/** Support address for replies and the call to action. */
export function supportEmail(): string {
  return process.env.LANDING_CONTACT_EMAIL?.trim() || 'soporte@cribal.uy'
}

export interface TrialEmail {
  subject: string
  html: string
  text: string
}

interface ReminderInput {
  organizationName: string
  trialEndsAt: Date
  daysLeft: number
  courtesy: boolean
}

function daysPhrase(days: number): string {
  return days === 1 ? '1 día' : `${days} días`
}

function paragraph(text: string): string {
  return `<p style="margin:0 0 14px 0;font-size:14px;line-height:1.5;color:#334155;">${text}</p>`
}

function ctaButton(href: string, label: string): string {
  return `<a href="${href}" target="_blank" style="display:inline-block;font-size:14px;font-weight:600;color:#ffffff;background:#0c1e3c;padding:10px 18px;border-radius:6px;text-decoration:none;">${label}</a>`
}

function body(title: string, paragraphs: string[], footnote: string): string {
  const pricing = `${getSiteUrl()}/precios`
  return emailShell(`
    ${renderHeader(title)}
    <tr>
      <td style="background:#ffffff;padding:24px 28px;">
        ${paragraphs.map(paragraph).join('\n')}
        ${ctaButton(pricing, 'Ver planes')}
        <p style="margin:18px 0 0 0;font-size:13px;color:#64748b;">${footnote}</p>
      </td>
    </tr>
    ${renderFooter()}
  `)
}

/** Reminder N days before the trial (or courtesy period) ends. */
export function buildTrialReminder(input: ReminderInput): TrialEmail {
  const org = input.organizationName
  const date = formatTrialDate(input.trialEndsAt)
  const left = daysPhrase(input.daysLeft)
  const period = input.courtesy ? 'tu período de cortesía' : 'tu prueba'
  const support = supportEmail()
  const subject = input.courtesy
    ? `Cribal · Tu período de cortesía termina en ${left}`
    : input.daysLeft === 1
      ? 'Cribal · Te queda 1 día de prueba'
      : `Cribal · Te quedan ${left} de prueba`

  const lines = [
    `${input.courtesy ? 'Tu período de cortesía' : 'Tu prueba'} de Cribal para ${org} termina el ${date} (en ${left}).`,
    'Para seguir recibiendo oportunidades sin cortes, activá tu plan: respondé este email o escribinos y lo activamos con vos.',
    `Si no lo activás, al terminar ${period} tu cuenta queda en solo lectura: vas a poder ver lo que ya tenés, pero Cribal deja de revisar ARCE y de enviarte alertas.`,
  ]
  const footnote = `¿Dudas? Escribinos a ${support}.`
  return {
    subject,
    html: body(
      input.courtesy ? `Tu período de cortesía termina en ${left}` : `Te quedan ${left} de prueba`,
      [
        `${input.courtesy ? 'Tu período de cortesía' : 'Tu prueba'} de Cribal para <strong>${escapeHtml(org)}</strong> termina el <strong>${escapeHtml(date)}</strong> (en ${left}).`,
        lines[1],
        lines[2],
      ],
      escapeHtml(footnote)
    ),
    text: [...lines, '', `Ver planes: ${getSiteUrl()}/precios`, footnote].join('\n'),
  }
}

/** "Tu prueba terminó": the account is now read-only. */
export function buildTrialExpired(input: { organizationName: string; courtesy: boolean }): TrialEmail {
  const org = input.organizationName
  const support = supportEmail()
  const title = input.courtesy ? 'Terminó tu período de cortesía' : 'Tu prueba terminó'
  const lines = [
    `${input.courtesy ? 'Terminó tu período de cortesía' : 'Terminó tu prueba'} de Cribal para ${org}.`,
    'Tu cuenta quedó en solo lectura: podés ver tus oportunidades y nichos, pero dejamos de revisar ARCE y de enviarte alertas.',
    `Para seguir, activá tu plan: respondé este email o escribinos a ${support} y lo activamos con vos.`,
  ]
  return {
    subject: `Cribal · ${title}`,
    html: body(
      title,
      [
        `${input.courtesy ? 'Terminó tu período de cortesía' : 'Terminó tu prueba'} de Cribal para <strong>${escapeHtml(org)}</strong>.`,
        lines[1],
        escapeHtml(lines[2]),
      ],
      'Mientras tanto, tus datos quedan guardados.'
    ),
    text: [...lines, '', `Ver planes: ${getSiteUrl()}/precios`, 'Mientras tanto, tus datos quedan guardados.'].join('\n'),
  }
}

export async function sendTrialEmail(to: string[], email: TrialEmail): Promise<void> {
  if (to.length === 0) return
  // Resend reports failures in the result (it does not throw): surface them, so
  // the daily job only stamps *SentAt for emails that really went out.
  const { error } = await getResend().emails.send({
    from: getEmailFrom(),
    to,
    subject: email.subject,
    html: email.html,
    text: email.text,
    replyTo: getEmailReplyTo() ?? supportEmail(),
  })
  if (error) throw new Error(`Resend: ${error.message}`)
}
