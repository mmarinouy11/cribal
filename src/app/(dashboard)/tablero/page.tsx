import Link from 'next/link'
import { redirect } from 'next/navigation'
import type { ReactNode } from 'react'
import { OpportunityStatus, RunStatus, NicheStatus, type Prisma } from '@prisma/client'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db/prisma'
import { Card } from '@/components/ui/card'
import { NicheCategoryBadge } from '@/components/niche/niche-badges'
import { Table, THead, TBody, Tr, Th, Td } from '@/components/ui/table'
import { ClickableRow } from '@/components/ui/clickable-row'
import { ScoreBadge } from '@/components/ui/score-badge'
import { StatusBadge } from '@/components/ui/status-badge'
import { CategoryBadge } from '@/components/ui/category-badge'
import { RunStatusBadge } from '@/components/ui/run-status-badge'
import { buttonClass } from '@/components/ui/button-styles'
import { RunPipelineButton } from '@/components/run-pipeline-button'
import { OnboardingBanner } from '@/components/onboarding-banner'
import { ClosingTimeline } from '@/components/dashboard/closing-timeline'
import { ClosedBadge } from '@/components/opportunity/closed-badge'
import { getUrgentOpportunities, getBusinessDaysUntilClosing } from '@/lib/pipeline/urgency'
import {
  HIDDEN_STORED_STATUSES,
  activeOpportunityWhere,
  closingThisWeekWhere,
  isOpportunityClosed,
} from '@/lib/opportunities/active'
import { closedRowStyle, CLOSED_TEXT } from '@/lib/opportunities/row-style'
import { onboardingBannerState } from '@/lib/onboarding'
import { computeNicheScore } from '@/lib/niche-score'
import { daysUntilNextRun } from '@/lib/cadence'
import { startOfToday, addDays, isClosingInPast } from '@/lib/dates'
import { cn } from '@/lib/cn'
import { formatDateDMY, formatSpanishDate, formatRelativeTime, formatDateTime, truncate } from '@/lib/format'
import { opportunityPedido } from '@/lib/opportunities/opportunity-labels'
import { loadPedidoItemNames } from '@/lib/opportunities/pedido-items'
import { closingCellLabel, CLOSING_TONE_CLASS } from '@/lib/opportunities/closing-cell'

function MetricCard({
  icon,
  iconColor,
  iconBg,
  value,
  valueClassName,
  label,
  extra,
  href,
}: {
  icon: string
  iconColor: string
  iconBg: string
  value: ReactNode
  valueClassName?: string
  label: string
  extra?: ReactNode
  href?: string
}) {
  const card = (
    <Card className={cn('h-full', href && 'cursor-pointer transition-shadow hover:shadow-md')}>
      <div className="p-5">
        <div className={cn('flex h-10 w-10 items-center justify-center rounded-[10px]', iconBg)}>
          <i className={cn('ti', icon, 'text-xl', iconColor)} aria-hidden />
        </div>
        <div
          className={cn(
            'mt-3 text-[#0c1e3c]',
            valueClassName ?? 'text-[32px] font-bold leading-none'
          )}
        >
          {value}
        </div>
        <div className="mt-1 text-xs text-[#64748b]">{label}</div>
        {extra}
      </div>
    </Card>
  )

  return href ? (
    <Link href={href} className="block h-full">
      {card}
    </Link>
  ) : (
    card
  )
}

export default async function DashboardPage() {
  const session = await auth()
  if (!session) redirect('/login')
  const companyId = session.user.companyId

  const sevenDaysAgo = new Date()
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7)
  const now = new Date()

  // Onboarding calibration items are never counted or shown as real opportunities.
  const realOpportunity: Prisma.OpportunityWhereInput = { companyId, source: { not: 'onboarding' } }
  // Single definition of "active" (status not inactive + closing not past), shared
  // with the email and lists via activeOpportunityWhere / isOpportunityActive.
  const activeWhere = activeOpportunityWhere(now)

  const [
    activeCount,
    newThisWeek,
    highlyRelevant,
    closingThisWeekCount,
    lastRun,
    company,
    recentOpportunities,
    timelineOpportunities,
    urgentAll,
    nichesActiveCount,
    activeNiches,
  ] = await Promise.all([
    prisma.opportunity.count({
      where: { ...realOpportunity, ...activeWhere },
    }),
    prisma.opportunity.count({
      where: {
        ...realOpportunity,
        status: OpportunityStatus.NUEVA,
        createdAt: { gte: sevenDaysAgo },
      },
    }),
    // "Muy relevantes": only ACTIVE opportunities scoring >= 8 (same rule as
    // "activas"), not the whole history including expired/discarded ones.
    prisma.opportunity.count({ where: { ...realOpportunity, ...activeWhere, score: { gte: 8 } } }),
    // "Cierran esta semana": same query rule as the ?cierranEstaSemana list, so the
    // card number and that list return the same set.
    prisma.opportunity.count({ where: { ...realOpportunity, ...closingThisWeekWhere(now) } }),
    // Only real pipeline runs drive "Última ejecución" — never the synthetic
    // onboarding calibration run.
    prisma.run.findFirst({
      where: { companyId, kind: { not: 'onboarding' } },
      orderBy: { startedAt: 'desc' },
    }),
    prisma.companyConfig.findUnique({
      where: { id: companyId },
      select: {
        lastSuccessfulRunAt: true,
        lookbackDays: true,
        registrationStatus: true,
        capabilities: true,
        relevantKeywords: true,
      },
    }),
    // "Oportunidades recientes": exclude discarded/archived (never show a
    // DESCARTADA like 1194/2026), newest first.
    prisma.opportunity.findMany({
      where: { ...realOpportunity, status: { notIn: HIDDEN_STORED_STATUSES } },
      orderBy: { createdAt: 'desc' },
      take: 10,
    }),
    prisma.opportunity.findMany({
      where: {
        ...realOpportunity,
        status: { notIn: HIDDEN_STORED_STATUSES },
        closingDate: { gte: startOfToday(), lte: addDays(new Date(), 14) },
      },
      select: {
        id: true,
        title: true,
        organismo: true,
        closingDate: true,
        score: true,
        status: true,
      },
      orderBy: { closingDate: 'asc' },
    }),
    getUrgentOpportunities(companyId),
    prisma.niche.count({
      where: {
        companyId,
        status: { notIn: [NicheStatus.DESCARTADO, NicheStatus.ARCHIVADO] },
      },
    }),
    prisma.niche.findMany({
      where: {
        companyId,
        status: { notIn: [NicheStatus.DESCARTADO, NicheStatus.ARCHIVADO] },
      },
      select: {
        id: true,
        label: true,
        category: true,
        failureCount: true,
        lastFailureAt: true,
        fitScore: true,
      },
    }),
  ])

  // Top niches by puntaje (0-10 combining fit + recurrence + recency).
  const topNiches = activeNiches
    .map((niche) => ({ ...niche, score: computeNicheScore(niche) }))
    .filter((niche) => niche.score >= 8)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)

  // Timeline items are guaranteed to have a closing date by the query filter. The
  // query over-fetches from startOfToday(), which keeps tenders that already
  // closed earlier today; drop those by instant so the "Hoy" column only shows
  // still-open closings.
  const timelineItems = timelineOpportunities
    .filter((o): o is typeof o & { closingDate: Date } => o.closingDate !== null)
    .filter((o) => !isClosingInPast(o.closingDate, now))
    .map((o) => ({ ...o, closingDate: o.closingDate }))

  // "Atención requerida" = closing within 3 business days. Over-fetches from
  // startOfToday(), so exclude anything already closed by instant. This is a pure
  // deadline check (not isOpportunityActive): it is about an UPCOMING closing, so a
  // worked opportunity whose closing already passed must not resurface here even
  // though it stays active elsewhere. ("Cierran esta semana" is counted above with
  // the shared closingThisWeekWhere so it matches its list.)
  const urgentOpportunities = urgentAll.filter(
    (o) =>
      o.closingDate !== null &&
      !isClosingInPast(o.closingDate, now) &&
      getBusinessDaysUntilClosing(o.closingDate) <= 3
  )

  // Item names for the "pedido" of both lists, batch-loaded once (no N+1).
  const pedidoItems = await loadPedidoItemNames([...recentOpportunities, ...urgentOpportunities])

  // Next scheduled automatic run, derived from the company's cadence.
  const lastSuccessfulRunAt = company?.lastSuccessfulRunAt ?? null
  const daysToNextRun = lastSuccessfulRunAt
    ? daysUntilNextRun(lastSuccessfulRunAt, company?.lookbackDays ?? 1, new Date())
    : null
  const nextRunLabel =
    daysToNextRun === null
      ? null
      : daysToNextRun === 0
        ? 'hoy'
        : daysToNextRun === 1
          ? 'mañana'
          : `en ${daysToNextRun} días`

  // "Última ejecución" reads the real run's own status — a COMPLETED run is
  // never shown as failed, and feedsChecked is irrelevant here.
  const lastRunValue = !lastRun
    ? 'Sin corridas'
    : lastRun.status === RunStatus.COMPLETED
      ? formatRelativeTime(lastRun.finishedAt ?? lastRun.startedAt)
      : lastRun.status === RunStatus.FAILED
        ? 'Última falló'
        : lastRun.status === RunStatus.PARTIAL
          ? 'Parcial'
          : 'Corriendo'

  // Show a notice when the latest real run failed or was partial.
  const runFailed =
    lastRun?.status === RunStatus.FAILED || lastRun?.status === RunStatus.PARTIAL
  const failedAt = runFailed ? formatDateTime(lastRun.finishedAt ?? lastRun.startedAt) : null
  const isPartialRun = lastRun?.status === RunStatus.PARTIAL
  const failureReason = lastRun?.failureReason ?? 'error inesperado'
  const failureDetail = lastRun?.failureDetail ?? undefined

  // No real pipeline run yet → clear empty state after registration.
  const noRealRun = !lastRun

  // Welcome/onboarding banner only while genuinely onboarding (not yet ACTIVE, or
  // an incomplete profile) — never for an established ACTIVE company.
  const bannerState = company
    ? onboardingBannerState({
        registrationStatus: company.registrationStatus,
        capabilities: company.capabilities,
        relevantKeywords: company.relevantKeywords,
      })
    : null

  return (
    <div className="space-y-6">
      {bannerState && <OnboardingBanner state={bannerState} />}

      {noRealRun && (
        <div className="flex items-start gap-3 rounded-xl border border-[#bae6fd] bg-[#f0f9ff] p-4">
          <i className="ti ti-player-play mt-0.5 text-lg text-[#06b6d4]" aria-hidden />
          <div className="flex-1">
            <p className="text-sm font-medium text-[#0c1e3c]">
              Todavía no corrió la primera criba. Corré la criba ahora o esperá la próxima corrida
              programada.
            </p>
            <div className="mt-2">
              <RunPipelineButton label="Correr la criba ahora" />
            </div>
          </div>
        </div>
      )}

      {runFailed && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4">
          <i className="ti ti-cloud-off mt-0.5 text-lg text-amber-600" aria-hidden />
          <div className="flex-1">
            <p className="text-sm font-medium text-[#92400e]" title={failureDetail}>
              {isPartialRun
                ? `La última actualización quedó incompleta: ${failureReason} (${failedAt}). Lo pendiente se reintenta automáticamente en la próxima corrida.`
                : `La última actualización falló: ${failureReason} (${failedAt}). Vamos a reintentar automáticamente en la próxima corrida.`}
            </p>
            <p className="mt-0.5 text-xs text-[#b45309]">
              También podés ejecutar la criba manualmente con el botón de arriba.
            </p>
          </div>
        </div>
      )}

      <header className="flex items-start justify-between">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.3px] text-[#0c1e3c]">Tablero</h1>
          <p className="text-[13px] text-[#94a3b8]">
            {session.user.companyName} · {formatSpanishDate(new Date())}
          </p>
        </div>
        <div className="flex items-center gap-4">
          <RunPipelineButton />
          <Link
            href="/oportunidades"
            className="text-xs font-medium text-[#06b6d4] hover:underline"
          >
            Ver todas las oportunidades →
          </Link>
        </div>
      </header>

      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-6">
        <MetricCard
          icon="ti-briefcase"
          iconColor="text-[#06b6d4]"
          iconBg="bg-[#e0f2fe]"
          value={activeCount}
          label="Oportunidades activas"
          href="/oportunidades?estado=activas"
        />
        <MetricCard
          icon="ti-sparkles"
          iconColor="text-[#8b5cf6]"
          iconBg="bg-[#ede9fe]"
          value={newThisWeek}
          label="Nuevas esta semana"
          href="/oportunidades?nuevasEstaSemana=true"
        />
        <MetricCard
          icon="ti-star"
          iconColor="text-[#f59e0b]"
          iconBg="bg-[#fef3c7]"
          value={highlyRelevant}
          label="Muy relevantes"
          href="/oportunidades?estado=activas&minScore=8"
        />
        <MetricCard
          icon="ti-clock"
          iconColor="text-[#10b981]"
          iconBg="bg-[#d1fae5]"
          value={lastRunValue}
          valueClassName="text-lg font-semibold leading-tight"
          label="Última ejecución"
          href="/ejecuciones"
          extra={
            <div className="mt-1.5 space-y-1">
              {nextRunLabel && (
                <div className="text-[11px] text-[#94a3b8]">Próxima: {nextRunLabel}</div>
              )}
              {runFailed && (
                <div className="text-[11px] font-medium text-[#b45309]" title={failureDetail}>
                  Falló: {failureReason}
                </div>
              )}
              {lastRun ? <RunStatusBadge status={lastRun.status} /> : null}
            </div>
          }
        />
        <MetricCard
          icon="ti-alarm"
          iconColor="text-[#ef4444]"
          iconBg="bg-[#fee2e2]"
          value={closingThisWeekCount}
          label="Cierran esta semana"
          href="/oportunidades?cierranEstaSemana=true"
        />
        <MetricCard
          icon="ti-bulb"
          iconColor="text-[#8b5cf6]"
          iconBg="bg-[#ede9fe]"
          value={nichesActiveCount}
          label="Nichos detectados"
          href="/nichos"
        />
      </section>

      <ClosingTimeline opportunities={timelineItems} />

      {urgentOpportunities.length > 0 && (
        <section className="space-y-3">
          <h2 className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.6px] text-[#94a3b8]">
            <i className="ti ti-alert-triangle text-sm text-[#dc2626]" aria-hidden />
            Atención requerida
          </h2>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {urgentOpportunities.map((opp) => {
              const businessDays = opp.closingDate
                ? getBusinessDaysUntilClosing(opp.closingDate)
                : 0
              return (
                <div key={opp.id} className="rounded-xl border border-red-100 bg-red-50 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p
                        className="truncate text-sm font-medium text-[#0c1e3c]"
                        title={opportunityPedido(opp, pedidoItems.get(opp.id)).full}
                      >
                        {opportunityPedido(opp, pedidoItems.get(opp.id)).text}
                      </p>
                      <p className="mt-0.5 text-[11px] font-semibold uppercase tracking-[0.4px] text-[#dc2626]">
                        CIERRA EN {businessDays} DÍA{businessDays === 1 ? '' : 'S'} HÁBIL
                        {businessDays === 1 ? '' : 'ES'}
                      </p>
                      <p className="mt-0.5 text-xs text-[#94a3b8]">
                        {opp.organismo ?? '—'} · {formatDateTime(opp.closingDate)} · Puntaje{' '}
                        {opp.score}
                      </p>
                    </div>
                    <Link
                      href={`/oportunidades/${opp.id}?tab=detalle`}
                      className={buttonClass('secondary', 'sm')}
                    >
                      Ver →
                    </Link>
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      )}

      {topNiches.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.6px] text-[#94a3b8]">
              <i className="ti ti-bulb text-sm" aria-hidden />
              Nichos destacados
            </h2>
            <Link href="/nichos" className="text-xs text-[#06b6d4] hover:underline">
              Ver todos los nichos →
            </Link>
          </div>
          <Card className="divide-y divide-[#e0f2fe]">
            {topNiches.map((niche) => (
              <div key={niche.id} className="flex items-center justify-between gap-3 px-5 py-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="min-w-0 truncate text-sm font-medium text-[#0c1e3c]">
                    {niche.label}
                  </span>
                  <NicheCategoryBadge category={niche.category} />
                </div>
                <div className="flex shrink-0 items-center gap-4 text-xs text-[#94a3b8]">
                  <span>
                    Puntaje {niche.score}/10 · {niche.failureCount} fallo
                    {niche.failureCount === 1 ? '' : 's'} · {formatRelativeTime(niche.lastFailureAt)}
                  </span>
                  <Link
                    href={`/nichos/${niche.id}`}
                    className="font-medium text-[#06b6d4] hover:underline"
                  >
                    Ver →
                  </Link>
                </div>
              </div>
            ))}
          </Card>
        </section>
      )}

      <Card className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-[#e0f2fe] px-5 py-4">
          <h2 className="text-[13px] font-semibold uppercase tracking-[0.4px] text-[#0c1e3c]">
            Oportunidades recientes
          </h2>
          <Link href="/oportunidades" className="text-xs text-[#06b6d4] hover:underline">
            Ver todas →
          </Link>
        </div>
        {recentOpportunities.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-[#6b7280]">
            Todavía no hay oportunidades. Corré la criba para empezar.
          </p>
        ) : (
          <Table>
            <THead>
              <Tr>
                <Th>Cierra</Th>
                <Th>Pedido</Th>
                <Th>Organismo</Th>
                <Th>Categoría</Th>
                <Th>Puntaje</Th>
                <Th>Estado</Th>
              </Tr>
            </THead>
            <TBody>
              {recentOpportunities.map((opp) => {
                const closed = isOpportunityClosed(opp.closingDate, now)
                const rowStyle = closedRowStyle(closed)
                const pedido = opportunityPedido(opp, pedidoItems.get(opp.id))
                const cierra = closingCellLabel(opp.closingDate, now, {
                  ofertada: opp.status === OpportunityStatus.OFERTADA,
                })
                return (
                  <ClickableRow key={opp.id} href={`/oportunidades/${opp.id}`} className={rowStyle.row}>
                    <Td
                      className="whitespace-nowrap"
                      title={`Publicada el ${formatDateDMY(opp.publicationDate ?? opp.createdAt)}`}
                    >
                      {cierra.kind === 'none' ? (
                        <span className="text-xs text-[#94a3b8]">Sin fecha</span>
                      ) : cierra.kind === 'closed' ? (
                        <ClosedBadge closingDate={opp.closingDate} now={now} />
                      ) : cierra.kind === 'closed-ofertada' ? (
                        <span className="text-xs text-[#64748b]">{cierra.label}</span>
                      ) : (
                        <div className="leading-tight">
                          <div className={cn('text-xs font-medium', closed ? CLOSED_TEXT : 'text-[#0c1e3c]')}>
                            {cierra.primary}
                          </div>
                          <div className={cn('text-[11px]', CLOSING_TONE_CLASS[cierra.tone])}>
                            {cierra.secondary}
                          </div>
                        </div>
                      )}
                    </Td>
                    <Td className="max-w-[420px]">
                      <span
                        className={cn('font-medium', closed ? CLOSED_TEXT : 'text-[#0c1e3c]')}
                        title={pedido.full}
                      >
                        {pedido.text}
                      </span>
                    </Td>
                    <Td
                      className={cn('max-w-[180px] truncate text-xs', closed ? CLOSED_TEXT : 'text-[#6b7280]')}
                      title={opp.organismo ?? undefined}
                    >
                      {truncate(opp.organismo ?? '—', 30)}
                    </Td>
                    <Td>
                      <CategoryBadge category={opp.category} muted={closed} />
                    </Td>
                    <Td>
                      <ScoreBadge score={opp.score} muted={closed} />
                    </Td>
                    <Td>
                      <div className="flex items-center gap-1.5">
                        <StatusBadge status={opp.status} muted={closed} />
                        <ClosedBadge closingDate={opp.closingDate} now={now} />
                      </div>
                    </Td>
                  </ClickableRow>
                )
              })}
            </TBody>
          </Table>
        )}
      </Card>
    </div>
  )
}
