import Link from 'next/link'
import { notFound } from 'next/navigation'
import type { BillingCycle } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { getActiveOrganization, getPageContext } from '@/lib/authz/request-context'
import { billingConfig } from '@/lib/billing/config'
import {
  annualSavings,
  annualSavingsBadge,
  annualSavingsLine,
  chargeAmount,
  LAUNCH_PRICE_LABEL,
  formatMoney, formatRate, formatUsdPrice, shortDay, PERIOD_LABEL, PLAN_LABEL, type FxUsed } from '@/lib/billing/catalog'
import { billingPlanForKind, isLive, isOpenPending, subscriptionStartDate } from '@/lib/billing/start'
import { organizationBillingPayments, organizationBillingSubscriptions } from '@/lib/billing/queries'
import { accessUntil, MP_SUBSCRIPTIONS_URL, NO_RATE_MESSAGE, quoteForOrganization } from '@/lib/billing/service'
import { getCurrentRate } from '@/lib/fx/rates'
import { syncPendingForOrganization } from '@/lib/billing/sync'
import {
  BILLING_STATUS_LABELS,
  changeNote,
  confirmChargeNote,
  PAYMENT_STATUS_LABELS,
  quoteNote,
  startNote,
  storedChargeLabel,
} from '@/lib/billing/display'
import { PLAN_LABELS, planStatusLabel, trialTerms } from '@/lib/plans'
import { formatTrialDate } from '@/lib/subscriptions/display'
import { NoAccess } from '@/components/ui/no-access'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Table, THead, TBody, Tr, Th, Td } from '@/components/ui/table'
import { SubscribeForm, type PeriodOption } from '@/components/billing/subscribe-form'
import { PendingCheckout } from '@/components/billing/pending-checkout'
import { ReturnPoller } from '@/components/billing/return-poller'
import { ManageSubscription } from '@/components/billing/manage-subscription'

export const dynamic = 'force-dynamic'

const PERIODS: BillingCycle[] = ['MONTHLY', 'ANNUAL']

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap gap-x-3 py-1.5 text-sm">
      <dt className="w-44 shrink-0 text-[#64748b]">{label}</dt>
      <dd className="text-[#0c1e3c]">{children}</dd>
    </div>
  )
}

/** "Plan y facturación" (PAG1): only with BILLING_ENABLED, for the organization's OWNER/ADMIN. */
export default async function PlanPage({ searchParams }: { searchParams: { mp?: string } }) {
  const config = billingConfig()
  if (!config.enabled) notFound()
  const ctx = await getPageContext()
  const org = await getActiveOrganization(ctx)
  if (!org || !org.canManage) return <NoAccess />

  // PAG1.5: don't depend on the webhook — a checkout pending for over a minute
  // is re-read from Mercado Pago (at most every 30 s) before rendering.
  await syncPendingForOrganization(org.id)
  const now = new Date()
  const [sub, subs, payments] = await Promise.all([
    prisma.subscription.findUnique({ where: { organizationId: org.id } }),
    organizationBillingSubscriptions(org.id),
    organizationBillingPayments(org.id),
  ])
  const live = subs.find(isLive) ?? null
  const ending = live ? null : subs.find((s) => s.status !== 'pending' && s.cancelAtPeriodEnd && !s.endedAt) ?? null
  const openPending = subs.filter((s) => isOpenPending(s, now))
  // A pending plan change of the live subscription, or a first checkout.
  const change = live ? openPending.find((s) => s.replacesId === live.id) ?? null : null
  const pending = live ? null : openPending[0] ?? null
  const billingPlan = billingPlanForKind(org.kind)
  const courtesy = Boolean(sub?.courtesy)
  const terms = trialTerms(courtesy)
  const returning = searchParams.mp === 'return'

  const startDate = subscriptionStartDate(sub, now)
  const startReason = !startDate ? null : sub?.status === 'ACTIVE' ? 'paid' : courtesy ? 'courtesy' : 'trial'
  // PAG1.2: prices in USD, charged in pesos at the current BCU rate.
  let fx: FxUsed | null = null
  if (config.currency !== 'USD' && billingPlan && !pending && !change) {
    const current = await getCurrentRate({ context: `página Plan org=${org.id}` })
    if (current.ok) fx = { rate: current.rate.rate, date: current.rate.date }
  }
  const chargesToday = !startDate
  const options: PeriodOption[] =
    billingPlan && !pending && !change
      ? await Promise.all(
          PERIODS.map(async (period) => {
            const quote = await quoteForOrganization(org.id, period, config)
            const current = live?.plan === quote.plan && live.period === period
            // PAG1.3: the annual card shows its savings, from the catalog (same numbers as the landing).
            const savings = period === 'ANNUAL' ? annualSavings(quote.plan, config, { clients: quote.clients }) : null
            return {
              period,
              label: current ? `${PERIOD_LABEL[period]} (tu plan actual)` : PERIOD_LABEL[period],
              amountLabel: `${formatUsdPrice(quote.gross)} ${period === 'MONTHLY' ? 'por mes' : 'por año'} IVA incl.`,
              note: quoteNote(quote, config.vatRate),
              savingsNote: savings ? annualSavingsLine(savings) : null,
              badge: savings ? annualSavingsBadge(savings) : null,
              launchLabel: quote.launchPrice ? LAUNCH_PRICE_LABEL : null,
              chargeNote:
                config.currency === 'USD'
                  ? null
                  : fx
                    ? confirmChargeNote(chargeAmount(quote.gross, config.currency, fx), quote.gross, chargesToday, period)
                    : NO_RATE_MESSAGE,
            }
          })
        )
      : []
  const liveAccessUntil = live ? accessUntil(sub, live) : null
  const changeOptions = live ? options.filter((o) => !(o.period === live.period && live.plan === billingPlan)) : []
  const nextCharge = live?.nextChargeAt ?? (live?.startDate && live.startDate > now ? live.startDate : null)

  return (
    <div className="space-y-8">
      <header className="space-y-2">
        <h1 className="text-[22px] font-semibold tracking-[-0.3px] text-[#0c1e3c]">Plan y facturación</h1>
        <p className="text-sm text-[#475569]">
          {config.currency === 'USD'
            ? 'Precios en dólares, más IVA.'
            : 'Precios en dólares, más IVA. Cobramos en pesos uruguayos con la cotización del BCU vigente antes de cada cobro.'}{' '}
          <Link href="/precios" className="font-medium text-[#0e7490] hover:underline">
            Ver planes
          </Link>
        </p>
      </header>

      {returning && <ReturnPoller organizationId={org.id} initialStatus={subs[0]?.status ?? null} />}

      <Card className="p-6">
        <h2 className="mb-3 text-base font-semibold text-[#0c1e3c]">Tu plan</h2>
        <dl>
          <Row label="Plan">{sub ? PLAN_LABELS[sub.plan] : '—'}</Row>
          <Row label="Estado">
            <Badge className="bg-[#e0f2fe] text-[#0e7490]">
              {sub ? planStatusLabel({ ...sub, courtesy }, now) : 'Sin plan'}
            </Badge>
          </Row>
          {sub?.status === 'TRIALING' && sub.trialEndsAt && (
            <Row label={`Fin ${terms.daysOf}`}>{formatTrialDate(sub.trialEndsAt)}</Row>
          )}
          {sub?.status === 'ACTIVE' && sub.currentPeriodEnd && (
            <Row label="Pagado hasta">{formatTrialDate(sub.currentPeriodEnd)}</Row>
          )}
          {live && (
            <>
              <Row label="Suscripción">
                {PLAN_LABEL[live.plan as 'EMPRESA' | 'SOCIO'] ?? live.plan} · {PERIOD_LABEL[live.period]} ·{' '}
                {storedChargeLabel(live)}
              </Row>
              <Row label="Próximo cobro">{nextCharge ? formatTrialDate(nextCharge) : 'Lo confirma Mercado Pago'}</Row>
            </>
          )}
          {sub?.status === 'ACTIVE' && !live && sub.activationSource !== 'MERCADOPAGO' && (
            <Row label="Forma de pago">Activado por el equipo de Cribal</Row>
          )}
        </dl>
      </Card>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-[#0c1e3c]">Suscripción con tarjeta</h2>
        <Card className="p-6">
          {live ? (
            <div className="space-y-4">
              <p className="text-sm text-[#475569]">
                Tu suscripción está {BILLING_STATUS_LABELS[live.status]?.toLowerCase() ?? live.status}. Mercado Pago cobra{' '}
                {storedChargeLabel(live)} a tu tarjeta.
                {live.currency !== 'USD' && ' Antes de cada cobro recalculamos el monto en pesos con la cotización vigente.'}
              </p>
              {change ? (
                <div className="space-y-3 rounded-xl border border-[#bae6fd] bg-[#f0f9ff] p-4">
                  <p className="text-sm text-[#0c1e3c]">
                    Cambio de plan pendiente: {PERIOD_LABEL[change.period].toLowerCase()} de{' '}
                    {storedChargeLabel(change)}
                    {change.startDate ? `, desde el ${formatTrialDate(change.startDate)}` : ''}. Falta confirmarlo en Mercado
                    Pago.
                  </p>
                  <PendingCheckout organizationId={org.id} billingSubscriptionId={change.id} checkoutUrl={change.initPoint} />
                </div>
              ) : (
                <ManageSubscription
                  organizationId={org.id}
                  planLabel={billingPlan ? PLAN_LABEL[billingPlan] : PLAN_LABEL[live.plan as 'EMPRESA' | 'SOCIO']}
                  options={changeOptions}
                  changeStartNote={changeNote(liveAccessUntil)}
                  accessUntilLabel={liveAccessUntil ? formatTrialDate(liveAccessUntil) : null}
                  cardUpdateUrl={MP_SUBSCRIPTIONS_URL}
                />
              )}
            </div>
          ) : pending ? (
            <div className="space-y-3">
              <p className="text-sm text-[#475569]">
                Empezaste una suscripción {PERIOD_LABEL[pending.period].toLowerCase()} de{' '}
                {storedChargeLabel(pending)} y Mercado Pago todavía no la
                confirmó.
              </p>
              <PendingCheckout organizationId={org.id} billingSubscriptionId={pending.id} checkoutUrl={pending.initPoint} />
            </div>
          ) : !billingPlan ? (
            <p className="text-sm text-[#475569]">
              Tu plan se factura por acuerdo.{' '}
              <Link href="/precios#contacto" className="font-medium text-[#0e7490] hover:underline">
                Escribinos
              </Link>{' '}
              para cualquier cambio.
            </p>
          ) : (
            <div className="space-y-4">
              {ending?.currentPeriodEnd && (
                <p className="text-sm text-[#92400e]">
                  Cancelaste tu suscripción: tenés acceso hasta el {formatTrialDate(ending.currentPeriodEnd)}.
                </p>
              )}
              <SubscribeForm
                organizationId={org.id}
                planLabel={PLAN_LABEL[billingPlan]}
                options={options}
                startNote={startNote(startDate, startReason)}
              />
            </div>
          )}
        </Card>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-[#0c1e3c]">Últimos pagos</h2>
        {payments.length === 0 ? (
          <p className="text-sm text-[#64748b]">Todavía no hay pagos.</p>
        ) : (
          <Card>
            <Table>
              <THead>
                <Tr>
                  <Th>Fecha</Th>
                  <Th>Monto</Th>
                  <Th>Estado</Th>
                  <Th>Detalle</Th>
                </Tr>
              </THead>
              <TBody>
                {payments.map((p) => (
                  <Tr key={p.id}>
                    <Td className="whitespace-nowrap">{formatTrialDate(p.paidAt ?? p.createdAt)}</Td>
                    <Td className="whitespace-nowrap">
                      {formatMoney(Number(p.amount), p.currency)}
                      {p.amountUsd !== null && p.fxRate !== null && (
                        <span className="block text-xs text-[#64748b]">
                          {formatMoney(Number(p.amountUsd), 'USD')} × {formatRate(Number(p.fxRate))}
                          {p.fxDate ? ` (BCU ${shortDay(p.fxDate.toISOString())})` : ''}
                        </span>
                      )}
                    </Td>
                    <Td>{PAYMENT_STATUS_LABELS[p.status] ?? p.status}</Td>
                    <Td className="text-[#64748b]">
                      {p.status === 'approved'
                        ? 'La factura electrónica te la enviamos por separado.'
                        : p.failureReason ?? ''}
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          </Card>
        )}
      </section>
    </div>
  )
}
