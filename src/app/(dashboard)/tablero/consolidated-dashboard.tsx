import Link from 'next/link'
import { NicheStatus, type Prisma } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import type { CompanyOption } from '@/lib/authz/context-core'
import { Card } from '@/components/ui/card'
import { Table, THead, TBody, Tr, Th, Td } from '@/components/ui/table'
import { ClickableRow } from '@/components/ui/clickable-row'
import { ScoreBadge } from '@/components/ui/score-badge'
import { StatusBadge } from '@/components/ui/status-badge'
import { NicheCategoryBadge } from '@/components/niche/niche-badges'
import { buttonClass } from '@/components/ui/button-styles'
import { ClosingTimeline } from '@/components/dashboard/closing-timeline'
import { CompanyBadge, CompanyBadges } from '@/components/company/company-badge'
import { SwitchCompanyLink } from '@/components/company/switch-company-link'
import { buildTimelineDays } from '@/lib/dashboard/build-timeline'
import { getBusinessDaysUntilClosing } from '@/lib/pipeline/urgency'
import { urgencyLevel, URGENCY_META } from '@/lib/urgency-utils'
import { closingLabel } from '@/lib/closing-label'
import { HIDDEN_STORED_STATUSES, OPEN_STATUSES, effectiveStatus } from '@/lib/opportunities/active'
import {
  consolidatedKpis,
  groupByTender,
  groupsInTab,
  rowFilters,
  rowTab,
} from '@/lib/opportunities/consolidated'
import { opportunityPedido } from '@/lib/opportunities/opportunity-labels'
import { loadPedidoItemNames } from '@/lib/opportunities/pedido-items'
import { computeNicheScore } from '@/lib/niche-score'
import { montevideoToday, addCivilDays, isClosingInPast, formatClosingDateTime } from '@/lib/dates'
import { formatRelativeTime, formatSpanishDate, truncateAtWord } from '@/lib/format'
import { toDisplayCase } from '@/lib/text/display-case'
import { getAccessLevel } from '@/lib/subscriptions/rules'
import { daysLeftLabel } from '@/lib/subscriptions/display'
import { cn } from '@/lib/cn'

// Tablero under "Todas mis empresas" (M6). Every block is ONE query with
// companyId IN (…) over the verified companies in scope — no per-company loop.
// Tender cards count DISTINCT tenders with the same functions as the
// consolidated /oportunidades list (lib/opportunities/consolidated.ts).

const CLIENTS_PAGE_SIZE = 10
const RECENT_TENDERS = 10

function Kpi({ value, label, href, icon }: { value: number; label: string; href: string; icon: string }) {
  return (
    <Link
      href={href}
      className="block rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-[#06b6d4] focus-visible:ring-offset-2"
    >
      <Card className="h-full cursor-pointer p-5 transition-shadow hover:shadow-md">
        <i className={cn('ti', icon, 'text-xl text-[#06b6d4]')} aria-hidden />
        <div className="mt-2 text-[32px] font-bold leading-none text-[#0c1e3c]">{value}</div>
        <div className="mt-1 text-xs text-[#64748b]">{label}</div>
      </Card>
    </Link>
  )
}

export async function ConsolidatedDashboard({
  companies,
  clientsPage,
}: {
  /** The verified companies in scope (getDashboardScope). */
  companies: CompanyOption[]
  clientsPage: number
}) {
  const companyIds = companies.map((c) => c.id)
  const nameOf = new Map(companies.map((c) => [c.id, c.name]))
  const now = new Date()
  const today = montevideoToday(now)
  const real: Prisma.OpportunityWhereInput = { companyId: { in: companyIds }, source: { not: 'onboarding' } }

  const [lightRows, companyRows, recentRows, timelineRows, urgentRows, niches] = await Promise.all([
    // KPIs + "Tus clientes" counts: light rows of every company.
    prisma.opportunity.findMany({
      where: real,
      select: { id: true, opportunityId: true, companyId: true, status: true, closingDate: true, createdAt: true, score: true, category: true },
    }),
    prisma.companyConfig.findMany({
      where: { id: { in: companyIds } },
      select: {
        id: true,
        lastSuccessfulRunAt: true,
        organization: { select: { subscription: { select: { status: true, trialEndsAt: true, courtesy: true } } } },
      },
    }),
    prisma.opportunity.findMany({
      where: { ...real, status: { notIn: HIDDEN_STORED_STATUSES } },
      orderBy: { createdAt: 'desc' },
      take: RECENT_TENDERS * companyIds.length,
    }),
    prisma.opportunity.findMany({
      where: { ...real, status: { notIn: HIDDEN_STORED_STATUSES }, closingDate: { gte: today, lte: addCivilDays(today, 14) } },
      orderBy: { closingDate: 'asc' },
    }),
    prisma.opportunity.findMany({
      where: { ...real, status: { in: OPEN_STATUSES }, closingDate: { gte: today, lte: addCivilDays(today, 10) } },
      orderBy: { closingDate: 'asc' },
    }),
    prisma.niche.findMany({
      where: { companyId: { in: companyIds }, status: { notIn: [NicheStatus.DESCARTADO, NicheStatus.ARCHIVADO] } },
      select: { id: true, companyId: true, label: true, category: true, failureCount: true, lastFailureAt: true, fitScore: true },
    }),
  ])

  const kpis = consolidatedKpis(lightRows, now)

  // "Tus clientes": per company (rows are tenders within one company).
  const companyFacts = new Map(companyRows.map((c) => [c.id, c]))
  const perCompany = companies.map((c) => {
    const rows = lightRows.filter((r) => r.companyId === c.id)
    const groups = groupByTender(rows, now)
    const sub = companyFacts.get(c.id)?.organization.subscription ?? null
    const readOnly = getAccessLevel(sub, now) === 'READ_ONLY'
    const trialNote =
      sub && !readOnly && sub.status === 'TRIALING' && sub.trialEndsAt
        ? `${sub.courtesy ? 'Cortesía' : 'Prueba'} · ${daysLeftLabel(sub.trialEndsAt, now)}`
        : null
    return {
      id: c.id,
      name: c.name,
      active: groupsInTab(groups, 'activas', now).length,
      newThisWeek: groupsInTab(groups, 'activas', now, rowFilters.newThisWeek(now)).length,
      closingThisWeek: groupsInTab(groups, 'activas', now, rowFilters.closingThisWeek(now)).length,
      lastRunAt: companyFacts.get(c.id)?.lastSuccessfulRunAt ?? null,
      subscription: readOnly ? 'Plan en solo lectura' : trialNote,
    }
  })
  const clientPages = Math.max(1, Math.ceil(perCompany.length / CLIENTS_PAGE_SIZE))
  const page = Math.min(Math.max(1, clientsPage), clientPages)
  const clientRows = perCompany.slice((page - 1) * CLIENTS_PAGE_SIZE, page * CLIENTS_PAGE_SIZE)

  // Tender-level blocks: one item per tender, a badge per company.
  const companiesOf = (key: string, rows: { opportunityId: string; companyId: string }[]) =>
    [...new Set(rows.filter((r) => r.opportunityId === key).map((r) => r.companyId))].map((id) => nameOf.get(id) ?? '')

  const urgent = groupByTender(
    urgentRows.filter(
      (o) => o.closingDate !== null && !isClosingInPast(o.closingDate, now) && getBusinessDaysUntilClosing(o.closingDate) <= 3
    ),
    now
  )
  const recent = groupByTender(recentRows, now).slice(0, RECENT_TENDERS)
  const timelineGroups = groupByTender(
    timelineRows.filter((o) => o.closingDate !== null && !isClosingInPast(o.closingDate, now)),
    now
  )

  const representatives = [...urgent, ...recent, ...timelineGroups].map((g) => g.rows[0])
  const pedidoItems = await loadPedidoItemNames(representatives)

  const timelineDays = buildTimelineDays(
    timelineGroups.map((g) => {
      const row = g.rows[0]
      const names = companiesOf(g.key, timelineRows)
      return {
        ...row,
        closingDate: row.closingDate as Date,
        // The company badge, as text in the dot's detail line.
        organismo: [row.organismo?.trim(), names.join(', ')].filter(Boolean).join(' · '),
      }
    }),
    pedidoItems,
    now
  )

  const topNiches = niches
    .map((n) => ({ ...n, score: computeNicheScore(n) }))
    .filter((n) => n.score >= 8)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)

  return (
    <div className="space-y-6">
      <header className="flex items-start justify-between">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.3px] text-[#0c1e3c]">Tablero</h1>
          <p className="text-[13px] text-[#94a3b8]">
            Todas mis empresas ({companies.length}) · {formatSpanishDate(now)}
          </p>
        </div>
        <Link href="/oportunidades" className="text-xs font-medium text-[#06b6d4] hover:underline">
          Ver todas las oportunidades →
        </Link>
      </header>

      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <Kpi icon="ti-briefcase" value={kpis.active} label="Licitaciones activas" href="/oportunidades?tab=activas" />
        <Kpi icon="ti-sparkles" value={kpis.newThisWeek} label="Nuevas esta semana" href="/oportunidades?tab=activas&nuevasEstaSemana=true" />
        <Kpi icon="ti-star" value={kpis.highlyRelevant} label="Muy relevantes" href="/oportunidades?tab=activas&minScore=8" />
        <Kpi icon="ti-alarm" value={kpis.closingThisWeek} label="Cierran esta semana" href="/oportunidades?tab=activas&cierranEstaSemana=true" />
        <Kpi icon="ti-bulb" value={niches.length} label="Nichos detectados" href="/nichos" />
      </section>

      <Card className="overflow-hidden">
        <div className="border-b border-[#e0f2fe] px-5 py-4">
          <h2 className="text-[13px] font-semibold uppercase tracking-[0.4px] text-[#0c1e3c]">Tus clientes</h2>
        </div>
        <Table>
          <THead>
            <Tr>
              <Th>Empresa</Th>
              <Th>Activas</Th>
              <Th>Nuevas esta semana</Th>
              <Th>Cierran esta semana</Th>
              <Th>Última revisión</Th>
              <Th>Plan</Th>
            </Tr>
          </THead>
          <TBody>
            {clientRows.map((c) => (
              <Tr key={c.id}>
                <Td>
                  <SwitchCompanyLink companyId={c.id} name={c.name} />
                </Td>
                <Td>{c.active}</Td>
                <Td>{c.newThisWeek}</Td>
                <Td>{c.closingThisWeek}</Td>
                <Td className="whitespace-nowrap text-[#6b7280]">
                  {c.lastRunAt ? formatRelativeTime(c.lastRunAt) : 'Todavía no'}
                </Td>
                <Td className="whitespace-nowrap text-xs text-[#6b7280]">{c.subscription ?? '—'}</Td>
              </Tr>
            ))}
          </TBody>
        </Table>
        {clientPages > 1 && (
          <div className="flex items-center justify-end gap-3 border-t border-[#e0f2fe] px-5 py-3 text-xs">
            {page > 1 && (
              <Link href={`/tablero?clientes=${page - 1}`} className="text-[#06b6d4] hover:underline">
                ← Anteriores
              </Link>
            )}
            <span className="text-[#94a3b8]">
              Página {page} de {clientPages}
            </span>
            {page < clientPages && (
              <Link href={`/tablero?clientes=${page + 1}`} className="text-[#06b6d4] hover:underline">
                Siguientes →
              </Link>
            )}
          </div>
        )}
      </Card>

      <ClosingTimeline days={timelineDays} />

      {urgent.length > 0 && (
        <section className="space-y-3">
          <h2 className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.6px] text-[#94a3b8]">
            <i className="ti ti-alert-triangle text-sm text-[#dc2626]" aria-hidden />
            Atención requerida
          </h2>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {urgent.map((g) => {
              const opp = g.rows[0]
              const pedido = opportunityPedido(opp, pedidoItems.get(opp.id))
              const urgency = urgencyLevel(opp.closingDate, now) ?? 'CRITICO'
              return (
                <div key={g.key} className="rounded-xl border border-red-100 bg-red-50 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-[#0c1e3c]" title={pedido.full}>
                        {pedido.text}
                      </p>
                      <p className="mt-0.5 text-[11px] font-semibold uppercase tracking-[0.4px]" style={{ color: URGENCY_META[urgency].color }}>
                        {opp.closingDate ? closingLabel(opp.closingDate, now) : ''}
                      </p>
                      <p className="mt-0.5 text-xs text-[#94a3b8]">
                        {[opp.organismo?.trim(), formatClosingDateTime(opp.closingDate)].filter(Boolean).join(' · ')}
                      </p>
                      <CompanyBadges className="mt-2" names={g.rows.map((r) => nameOf.get(r.companyId) ?? '')} />
                    </div>
                    <Link href={`/oportunidades/${opp.id}?tab=detalle`} className={cn(buttonClass('secondary', 'sm'), 'shrink-0 whitespace-nowrap')}>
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
          <h2 className="text-[13px] font-semibold uppercase tracking-[0.4px] text-[#0c1e3c]">Oportunidades recientes</h2>
          <Link href="/oportunidades" className="text-xs text-[#06b6d4] hover:underline">
            Ver todas →
          </Link>
        </div>
        {recent.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-[#6b7280]">Todavía no hay oportunidades.</p>
        ) : (
          <Table>
            <THead>
              <Tr>
                <Th>Pedido</Th>
                <Th>Organismo</Th>
                <Th>Empresa</Th>
                <Th>Puntaje</Th>
                <Th>Estado</Th>
              </Tr>
            </THead>
            <TBody>
              {recent.map((g) => {
                const opp = g.rows[0]
                const pedido = opportunityPedido(opp, pedidoItems.get(opp.id))
                return (
                  <ClickableRow key={g.key} href={`/oportunidades/${opp.id}`}>
                    <Td className="max-w-[380px]">
                      <span className="font-medium text-[#0c1e3c]" title={pedido.full}>
                        {pedido.text}
                      </span>
                    </Td>
                    <Td className="max-w-[180px] truncate text-xs text-[#6b7280]" title={opp.organismo ?? undefined}>
                      {truncateAtWord(opp.organismo ?? '—', 30)}
                    </Td>
                    <Td>
                      <CompanyBadges names={g.rows.map((r) => nameOf.get(r.companyId) ?? '')} />
                    </Td>
                    <Td>
                      <ScoreBadge score={Math.max(...g.rows.map((r) => r.score))} />
                    </Td>
                    <Td>
                      <StatusBadge status={effectiveStatus(opp, now)} outcome={opp.outcome} muted={rowTab(opp, now) !== 'activas'} />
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
            {topNiches.map((n) => (
              <div key={n.id} className="flex items-center justify-between gap-3 px-5 py-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="min-w-0 truncate text-sm font-medium text-[#0c1e3c]">{toDisplayCase(n.label)}</span>
                  <NicheCategoryBadge category={n.category} />
                  <CompanyBadge name={nameOf.get(n.companyId) ?? ''} />
                </div>
                <div className="flex shrink-0 items-center gap-4 text-xs text-[#94a3b8]">
                  <span>
                    Puntaje {n.score}/10 · {formatRelativeTime(n.lastFailureAt)}
                  </span>
                  <Link href={`/nichos/${n.id}`} className="font-medium text-[#06b6d4] hover:underline">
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
