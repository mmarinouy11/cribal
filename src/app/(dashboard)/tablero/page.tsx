import Link from 'next/link'
import { UnknownClosing } from '@/components/opportunity/unknown-closing'
import type { ReactNode } from 'react'
import { OpportunityStatus, RunStatus, NicheStatus, type Prisma } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { getActiveOrganization, getDashboardScope, getPageContext, tryActiveCompanyScope } from '@/lib/authz/request-context'
import { isBillingEnabled } from '@/lib/billing/config'
import { hasOpenBillingSubscription } from '@/lib/billing/queries'
import { choosePlanNotice } from '@/lib/billing/plan-access'
import { ConsolidatedDashboard } from './consolidated-dashboard'
import { FiscalIdsBanner } from '@/components/company/fiscal-ids-banner'
import { fiscalIdsProblems } from '@/lib/rut-uy'
import { scopedWhere } from '@/lib/authz/guards'
import { NoAccess } from '@/components/ui/no-access'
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
import { RUN_TIME_LABEL } from '@/lib/schedule'
import { OnboardingBanner } from '@/components/onboarding-banner'
import { ClosingTimeline } from '@/components/dashboard/closing-timeline'
import { buildTimelineDays } from '@/lib/dashboard/build-timeline'
import { formatLastReviewLabel, formatNextReviewLabel } from '@/lib/review-schedule'
import { getUrgentOpportunities, getBusinessDaysUntilClosing } from '@/lib/pipeline/urgency'
import { urgencyLevel, URGENCY_META } from '@/lib/urgency-utils'
import { closingLabel } from '@/lib/closing-label'
import {
  HIDDEN_STORED_STATUSES,
  activeOpportunityWhere,
  closingThisWeekWhere,
  effectiveStatus,
} from '@/lib/opportunities/active'
import { closedRowStyle, CLOSED_TEXT } from '@/lib/opportunities/row-style'
import { onboardingBannerState } from '@/lib/onboarding'
import { computeNicheScore } from '@/lib/niche-score'
import {
  montevideoToday,
  addCivilDays,
  isClosingInPast,
  formatClosingDateTime,
  formatWallDate,
} from '@/lib/dates'
import { cn } from '@/lib/cn'
import { formatDateDMY, formatSpanishDate, formatRelativeTime, formatDateTime, truncateAtWord } from '@/lib/format'
import { opportunityPedido } from '@/lib/opportunities/opportunity-labels'
import { toDisplayCase } from '@/lib/text/display-case'
import { loadPedidoItemNames } from '@/lib/opportunities/pedido-items'
import { isTerminalOpportunity } from '@/lib/opportunities/opportunity-status'
import { closingCellLabel, CLOSING_TONE_CLASS } from '@/lib/opportunities/closing-cell'
import { MANUAL_RUN_KIND } from '@/lib/opportunities/manual-add'
import { withFallbackBuyers } from '@/lib/opportunities/buyer'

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
    <Link
      href={href}
      className="block h-full rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-[#06b6d4] focus-visible:ring-offset-2"
    >
      {card}
    </Link>
  ) : (
    card
  )
}

type SearchParams = { [key: string]: string | string[] | undefined }

/** The "Elegir plan" notice (PAG1.3), or null. */
async function tableroPlanNotice(ctx: Awaited<ReturnType<typeof getPageContext>>): Promise<ReactNode> {
  if (!isBillingEnabled()) return null
  const org = await getActiveOrganization(ctx)
  if (!org?.canManage) return null
  const now = new Date()
  const sub = org.subscription
  const base = { billingEnabled: true, canManage: true, sub: sub ? { ...sub, courtesy: Boolean(sub.courtesy) } : null, now }
  // Only query billing rows when the dates already call for the notice.
  if (!choosePlanNotice({ ...base, hasOpenBillingSubscription: false })) return null
  const notice = choosePlanNotice({ ...base, hasOpenBillingSubscription: await hasOpenBillingSubscription(org.id, now) })
  if (!notice) return null
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4">
      <i className="ti ti-credit-card text-lg text-amber-600" aria-hidden />
      <p className="flex-1 text-sm font-medium text-[#92400e]">{notice.message}</p>
      <Link href={notice.href} className={buttonClass('primary', 'sm')}>
        Elegir plan
      </Link>
    </div>
  )
}

export default async function DashboardPage({ searchParams = {} }: { searchParams?: SearchParams }) {
  const ctx = await getPageContext()
  // PAG1.3: a manager whose trial / courtesy ends within 7 days and who has no
  // card subscription yet is asked to choose a plan.
  const planNotice = await tableroPlanNotice(ctx)
  // "Todas mis empresas": the consolidated tablero over every company in scope.
  const dashboard = await getDashboardScope(ctx)
  if (dashboard?.scope.kind === 'all') {
    const clientsPage = Number(Array.isArray(searchParams.clientes) ? searchParams.clientes[0] : searchParams.clientes) || 1
    return (
      <div className="space-y-6">
        {planNotice}
        <ConsolidatedDashboard companies={dashboard.companies} clientsPage={clientsPage} />
      </div>
    )
  }
  const scope = await tryActiveCompanyScope(ctx, 'READ')
  if (!scope) return <NoAccess />
  const companyId = scope.companyId
  const fiscalProfile = await prisma.companyProfile.findUnique({ where: { companyId }, select: { legalName: true, rut: true } })
  const missingFiscalIds = fiscalIdsProblems(fiscalProfile?.legalName, fiscalProfile?.rut).length > 0

  const sevenDaysAgo = new Date()
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7)
  const now = new Date()

  // Onboarding calibration items are never counted or shown as real opportunities.
  const realOpportunity: Prisma.OpportunityWhereInput = scopedWhere(scope, {
    source: { not: 'onboarding' },
  })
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
      where: scopedWhere(scope, { kind: { notIn: ['onboarding', MANUAL_RUN_KIND] } }),
      orderBy: { startedAt: 'desc' },
    }),
    prisma.companyConfig.findUnique({
      where: { id: companyId },
      select: {
        companyName: true,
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
        closingDate: { gte: montevideoToday(now), lte: addCivilDays(montevideoToday(now), 14) },
      },
      select: {
        id: true,
        title: true,
        organismo: true,
        description: true,
        objectDescription: true,
        externalId: true,
        tenderItems: true,
        closingDate: true,
        score: true,
        status: true,
      },
      orderBy: { closingDate: 'asc' },
    }),
    getUrgentOpportunities(companyId),
    prisma.niche.count({
      where: scopedWhere(scope, {
        status: { notIn: [NicheStatus.DESCARTADO, NicheStatus.ARCHIVADO] },
      }),
    }),
    prisma.niche.findMany({
      where: scopedWhere(scope, {
        status: { notIn: [NicheStatus.DESCARTADO, NicheStatus.ARCHIVADO] },
      }),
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

  // Timeline rows are guaranteed to have a closing date by the query filter. The
  // query over-fetches from montevideoToday(), which keeps tenders that already
  // closed earlier today; drop those by instant so the "Hoy" column only shows
  // still-open closings.
  const timelineRows = timelineOpportunities
    .filter((o): o is typeof o & { closingDate: Date } => o.closingDate !== null)
    .filter((o) => !isClosingInPast(o.closingDate, now))
    .map((o) => ({ ...o, closingDate: o.closingDate }))

  // "Atención requerida" = closing within 3 business days. Over-fetches from
  // montevideoToday(), so exclude anything already closed by instant. This is a pure
  // deadline check (not isOpportunityActive): it is about an UPCOMING closing, so a
  // worked opportunity whose closing already passed must not resurface here even
  // though it stays active elsewhere. ("Cierran esta semana" is counted above with
  // the shared closingThisWeekWhere so it matches its list.)
  const urgentOpportunities = (await withFallbackBuyers(urgentAll)).filter(
    (o) =>
      o.closingDate !== null &&
      !isClosingInPast(o.closingDate, now) &&
      getBusinessDaysUntilClosing(o.closingDate) <= 3
  )

  // Item names for the "pedido" of every list + the timeline, batch-loaded once.
  const pedidoItems = await loadPedidoItemNames([
    ...recentOpportunities,
    ...urgentOpportunities,
    ...timelineRows,
  ])

  // 14-day closing timeline model (day buckets + urgency-coloured dots).
  const timelineDays = buildTimelineDays(timelineRows, pedidoItems, now)

  // "Última ejecución": absolute Montevideo time of the last review and the next
  // scheduled review from the real L–V 12:00 schedule (weekends skipped).
  const lastRunInstant = lastRun ? (lastRun.finishedAt ?? lastRun.startedAt) : null
  const lastRunValue = lastRunInstant ? formatLastReviewLabel(lastRunInstant, now) : 'Sin revisiones'
  const nextReviewLabel = formatNextReviewLabel(now)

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

  // Right after adding a company from "Mi organización" (?nueva=1).
  const justAdded = searchParams.nueva === '1' && company !== null && noRealRun

  return (
    <div className="space-y-6">
      {planNotice}
      {missingFiscalIds && <FiscalIdsBanner companyId={companyId} />}
      {bannerState && <OnboardingBanner state={bannerState} />}

      {justAdded && (
        <div className="flex items-start gap-3 rounded-xl border border-[#bae6fd] bg-[#f0f9ff] p-4">
          <i className="ti ti-circle-check mt-0.5 text-lg text-[#06b6d4]" aria-hidden />
          <div className="flex-1">
            <p className="text-sm font-medium text-[#0c1e3c]">
              Listo. La primera revisión de {company.companyName} corre el próximo día hábil a las{' '}
              {RUN_TIME_LABEL}, o podés correrla ahora.
            </p>
            <div className="mt-2">
              <RunPipelineButton label="Correr la criba ahora" />
            </div>
          </div>
        </div>
      )}

      {noRealRun && !justAdded && (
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
            {company?.companyName ?? ''} · {formatSpanishDate(new Date())}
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
          href="/oportunidades?tab=activas"
        />
        <MetricCard
          icon="ti-sparkles"
          iconColor="text-[#8b5cf6]"
          iconBg="bg-[#ede9fe]"
          value={newThisWeek}
          label="Nuevas esta semana"
          href="/oportunidades?tab=activas&nuevasEstaSemana=true"
        />
        <MetricCard
          icon="ti-star"
          iconColor="text-[#f59e0b]"
          iconBg="bg-[#fef3c7]"
          value={highlyRelevant}
          label="Muy relevantes"
          href="/oportunidades?tab=activas&minScore=8"
        />
        <MetricCard
          icon="ti-clock"
          iconColor="text-[#10b981]"
          iconBg="bg-[#d1fae5]"
          value={lastRunValue}
          valueClassName="text-lg font-semibold leading-tight"
          label="Última revisión"
          href="/ejecuciones"
          extra={
            <div className="mt-1.5 space-y-1">
              <div className="text-[11px] text-[#94a3b8]">Próxima: {nextReviewLabel}</div>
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
          href="/oportunidades?tab=activas&cierranEstaSemana=true"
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

      <ClosingTimeline days={timelineDays} />

      {urgentOpportunities.length > 0 && (
        <section className="space-y-3">
          <h2 className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.6px] text-[#94a3b8]">
            <i className="ti ti-alert-triangle text-sm text-[#dc2626]" aria-hidden />
            Atención requerida
          </h2>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {urgentOpportunities.map((opp) => {
              const pedido = opportunityPedido(opp, pedidoItems.get(opp.id))
              const urgency = urgencyLevel(opp.closingDate, now) ?? 'CRITICO'
              const countdown = opp.closingDate
                ? closingLabel(opp.closingDate, now)
                : ''
              return (
                <div key={opp.id} className="rounded-xl border border-red-100 bg-red-50 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p
                        className="truncate text-sm font-medium text-[#0c1e3c]"
                        title={pedido.text !== pedido.full ? pedido.full : undefined}
                      >
                        {pedido.text}
                      </p>
                      <p
                        className="mt-0.5 text-[11px] font-semibold uppercase tracking-[0.4px]"
                        style={{ color: URGENCY_META[urgency].color }}
                      >
                        {countdown}
                      </p>
                      <p className="mt-0.5 text-xs text-[#94a3b8]">
                        {[opp.organismo?.trim(), formatClosingDateTime(opp.closingDate), `Puntaje ${opp.score}`]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                    <Link
                      href={`/oportunidades/${opp.id}?tab=detalle`}
                      className={cn(buttonClass('secondary', 'sm'), 'shrink-0 whitespace-nowrap')}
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
                const effective = effectiveStatus(opp, now)
                const closed = effective === OpportunityStatus.CERRADA
                const rowStyle = closedRowStyle(closed)
                const pedido = opportunityPedido(opp, pedidoItems.get(opp.id))
                const cierra = closingCellLabel(opp.closingDate, now, { terminal: isTerminalOpportunity(opp) })
                return (
                  <ClickableRow key={opp.id} href={`/oportunidades/${opp.id}`} className={rowStyle.row}>
                    <Td
                      className="whitespace-nowrap"
                      title={`Publicada el ${
                        opp.publicationDate
                          ? formatWallDate(opp.publicationDate)
                          : formatDateDMY(opp.createdAt)
                      }`}
                    >
                      {cierra.kind === 'none' ? (
                        <UnknownClosing />
                      ) : cierra.kind === 'closed' ? (
                        <span className="text-xs text-[#64748b]">{cierra.label}</span>
                      ) : (
                        <div className="leading-tight">
                          <div className={cn('text-xs font-medium', closed ? CLOSED_TEXT : 'text-[#0c1e3c]')}>
                            {cierra.primary}
                          </div>
                          {cierra.secondary && (
                            <div className={cn('text-[11px]', CLOSING_TONE_CLASS[cierra.tone])}>
                              {cierra.secondary}
                            </div>
                          )}
                        </div>
                      )}
                    </Td>
                    <Td className="max-w-[420px]">
                      <span
                        className={cn('font-medium', closed ? CLOSED_TEXT : 'text-[#0c1e3c]')}
                        title={pedido.text !== pedido.full ? pedido.full : undefined}
                      >
                        {pedido.text}
                      </span>
                    </Td>
                    <Td
                      className={cn('max-w-[180px] truncate text-xs', closed ? CLOSED_TEXT : 'text-[#6b7280]')}
                      title={opp.organismo ?? undefined}
                    >
                      {truncateAtWord(opp.organismo ?? '—', 30)}
                    </Td>
                    <Td>
                      <CategoryBadge category={opp.category} muted={closed} />
                    </Td>
                    <Td>
                      <ScoreBadge score={opp.score} muted={closed} />
                    </Td>
                    <Td>
                      <StatusBadge status={effective} outcome={opp.outcome} muted={closed} />
                    </Td>
                  </ClickableRow>
                )
              })}
            </TBody>
          </Table>
        )}
      </Card>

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
                    {toDisplayCase(niche.label)}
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
    </div>
  )
}
