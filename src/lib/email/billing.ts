import { emailShell, escapeHtml, renderFooter, renderHeader } from './branding'
import { getSiteUrl } from '@/lib/site-url'
import { formatTrialDate } from '@/lib/subscriptions/display'
import { formatMoney, formatRate, PERIOD_LABEL, PLAN_LABEL, shortDay, type BillingPlan } from '@/lib/billing/catalog'
import { supportEmail, type TrialEmail } from './subscription'
import type { BillingCycle } from '@prisma/client'

// PAG1: card billing e-mails (payment approved / rejected, subscription
// cancelled). Spanish (voseo), HTML + text, same look as the trial e-mails.
// Pure builders; sending goes through sendTrialEmail.

/** Where the payer manages the card (Mercado Pago's subscriptions page). */
export const MP_CARD_URL = 'https://www.mercadopago.com.uy/subscriptions'

function paragraph(html: string): string {
  return `<p style="margin:0 0 14px 0;font-size:14px;line-height:1.5;color:#334155;">${html}</p>`
}

function ctaButton(href: string, label: string): string {
  return `<a href="${escapeHtml(href)}" target="_blank" style="display:inline-block;font-size:14px;font-weight:600;color:#ffffff;background:#0c1e3c;padding:10px 18px;border-radius:6px;text-decoration:none;">${escapeHtml(label)}</a>`
}

function render(title: string, paragraphsHtml: string[], cta: { href: string; label: string }, footnote: string): string {
  return emailShell(`
    ${renderHeader(title)}
    <tr>
      <td style="background:#ffffff;padding:24px 28px;">
        ${paragraphsHtml.map(paragraph).join('\n')}
        ${ctaButton(cta.href, cta.label)}
        <p style="margin:18px 0 0 0;font-size:13px;color:#64748b;">${escapeHtml(footnote)}</p>
      </td>
    </tr>
    ${renderFooter()}
  `)
}

function planUrl(): string {
  return `${getSiteUrl()}/plan`
}

function planName(plan: string, period: BillingCycle): string {
  const label = PLAN_LABEL[plan as BillingPlan] ?? plan
  return `${label} ${PERIOD_LABEL[period].toLowerCase()}`
}

const REJECTION_REASONS: Readonly<Record<string, string>> = {
  cc_rejected_insufficient_amount: 'la tarjeta no tiene fondos suficientes',
  cc_rejected_bad_filled_security_code: 'el código de seguridad no es correcto',
  cc_rejected_bad_filled_date: 'la fecha de vencimiento no es correcta',
  cc_rejected_bad_filled_card_number: 'el número de tarjeta no es correcto',
  cc_rejected_call_for_authorize: 'el banco pide que autorices el pago',
  cc_rejected_card_disabled: 'la tarjeta está deshabilitada',
  cc_rejected_duplicated_payment: 'el pago estaba duplicado',
  cc_rejected_high_risk: 'Mercado Pago lo rechazó por seguridad',
  cc_rejected_max_attempts: 'se superó la cantidad de intentos',
  cc_rejected_card_error: 'la tarjeta no pudo procesar el pago',
  'reintentando el cobro': 'el cobro no salió y Mercado Pago lo está reintentando',
}

/** A Mercado Pago status_detail in plain Spanish. */
export function rejectionReason(code: string): string {
  return REJECTION_REASONS[code] ?? 'la tarjeta rechazó el pago'
}

export interface ApprovedInput {
  organizationName: string
  plan: string
  period: BillingCycle
  amount: number
  currency: string
  paidAt: Date
  periodEnd: Date
  /** The next charge (normally the period end). */
  nextChargeAt: Date | null
  /** PAG1.2: a peso charge's USD price (VAT included) and BCU rate. */
  amountUsd?: number | null
  fxRate?: number | null
  fxDate?: Date | null
}

/** PAG1.2: "Plan Empresa · USD 35,38 (IVA incl.) · cotización BCU 16/12 $ 43,512 · cobrado $ 1.539,45". */
export function approvedChargeLine(input: Pick<ApprovedInput, 'plan' | 'amount' | 'currency' | 'amountUsd' | 'fxRate' | 'fxDate'>): string | null {
  if (input.amountUsd == null || input.fxRate == null || !input.fxDate) return null
  const label = PLAN_LABEL[input.plan as BillingPlan] ?? input.plan
  return [
    `Plan ${label}`,
    `${formatMoney(input.amountUsd, 'USD')} (IVA incl.)`,
    `cotización BCU ${shortDay(input.fxDate.toISOString())} ${formatRate(input.fxRate)}`,
    `cobrado ${formatMoney(input.amount, input.currency)}`,
  ].join(' · ')
}

export function buildPaymentApproved(input: ApprovedInput): TrialEmail {
  const amount = formatMoney(input.amount, input.currency)
  const from = formatTrialDate(input.paidAt)
  const to = formatTrialDate(input.periodEnd)
  const next = formatTrialDate(input.nextChargeAt ?? input.periodEnd)
  const plan = planName(input.plan, input.period)
  const invoice = 'La factura electrónica te la enviamos por separado.'
  const footnote = `¿Dudas? Escribinos a ${supportEmail()}.`
  const detail = approvedChargeLine(input)
  return {
    subject: `Cribal · Recibimos tu pago de ${amount}`,
    html: render(
      'Recibimos tu pago',
      [
        `Recibimos tu pago de <strong>${escapeHtml(amount)}</strong> (IVA incluido) por el plan ${escapeHtml(plan)} de <strong>${escapeHtml(input.organizationName)}</strong>.`,
        ...(detail ? [escapeHtml(detail)] : []),
        `Período: del ${escapeHtml(from)} al ${escapeHtml(to)}.<br>Próximo cobro: <strong>${escapeHtml(next)}</strong>.`,
        escapeHtml(invoice),
      ],
      { href: planUrl(), label: 'Ver mi plan' },
      footnote
    ),
    text: [
      `Recibimos tu pago de ${amount} (IVA incluido) por el plan ${plan} de ${input.organizationName}.`,
      ...(detail ? [detail] : []),
      `Período: del ${from} al ${to}.`,
      `Próximo cobro: ${next}.`,
      invoice,
      '',
      `Ver mi plan: ${planUrl()}`,
      footnote,
    ].join('\n'),
  }
}

export interface RejectedInput {
  organizationName: string
  amount: number
  currency: string
  /** Mercado Pago status_detail. */
  reason: string
  accessUntil: Date | null
}

export function buildPaymentRejected(input: RejectedInput): TrialEmail {
  const amount = formatMoney(input.amount, input.currency)
  const why = rejectionReason(input.reason)
  const until = input.accessUntil ? formatTrialDate(input.accessUntil) : null
  const access = until
    ? `Seguís teniendo acceso hasta el ${until}. Mercado Pago reintenta el cobro en los próximos días; para que no se corte, revisá o cambiá tu tarjeta.`
    : 'Mercado Pago reintenta el cobro en los próximos días; para que no se corte, revisá o cambiá tu tarjeta.'
  const footnote = `¿Dudas? Escribinos a ${supportEmail()}.`
  return {
    subject: 'Cribal · No pudimos cobrar tu suscripción',
    html: render(
      'No pudimos cobrar tu suscripción',
      [
        `Mercado Pago no pudo cobrar <strong>${escapeHtml(amount)}</strong> de la suscripción de <strong>${escapeHtml(input.organizationName)}</strong>: ${escapeHtml(why)}.`,
        until
          ? `Seguís teniendo acceso hasta el <strong>${escapeHtml(until)}</strong>. Mercado Pago reintenta el cobro en los próximos días; para que no se corte, revisá o cambiá tu tarjeta.`
          : escapeHtml(access),
      ],
      { href: MP_CARD_URL, label: 'Actualizar tarjeta' },
      footnote
    ),
    text: [
      `Mercado Pago no pudo cobrar ${amount} de la suscripción de ${input.organizationName}: ${why}.`,
      access,
      '',
      `Actualizar tarjeta (en Mercado Pago, Suscripciones): ${MP_CARD_URL}`,
      `Tu plan en Cribal: ${planUrl()}`,
      footnote,
    ].join('\n'),
  }
}

export function buildSubscriptionCancelled(input: { organizationName: string; accessUntil: Date | null }): TrialEmail {
  const until = input.accessUntil ? formatTrialDate(input.accessUntil) : null
  const access = until ? `Seguís teniendo acceso hasta el ${until}.` : 'Tu acceso termina al fin del período que ya pagaste.'
  const footnote = '¿Cambiaste de idea? Podés volver a suscribirte cuando quieras.'
  return {
    subject: 'Cribal · Cancelamos tu suscripción',
    html: render(
      'Cancelamos tu suscripción',
      [
        `Cancelamos la suscripción de <strong>${escapeHtml(input.organizationName)}</strong>: no vamos a volver a cobrarte.`,
        until ? `Seguís teniendo acceso hasta el <strong>${escapeHtml(until)}</strong>.` : escapeHtml(access),
      ],
      { href: planUrl(), label: 'Ver mi plan' },
      footnote
    ),
    text: [
      `Cancelamos la suscripción de ${input.organizationName}: no vamos a volver a cobrarte.`,
      access,
      '',
      `Ver mi plan: ${planUrl()}`,
      footnote,
    ].join('\n'),
  }
}
