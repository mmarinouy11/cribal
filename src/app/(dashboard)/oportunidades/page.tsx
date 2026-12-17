import Link from 'next/link'
import { UnknownClosing } from '@/components/opportunity/unknown-closing'
import { OpportunityStatus, Prisma } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { Card } from '@/components/ui/card'
import { Table, THead, TBody, Tr, Th, Td } from '@/components/ui/table'
import { ClickableRow } from '@/components/ui/clickable-row'
import { ScoreBadge } from '@/components/ui/score-badge'
import { CategoryBadge } from '@/components/ui/category-badge'
import { StatusBadge } from '@/components/ui/status-badge'
import { Pagination } from '@/components/ui/pagination'
import { OpportunitiesFilters } from '@/components/opportunities-filters'
import { OpportunityTabs, type OpportunityTab } from '@/components/opportunity/opportunity-tabs'
import { OpportunityRowActions } from '@/components/opportunity/opportunity-row-actions'
import { AddArceTender, ManualOriginBadge } from '@/components/opportunity/add-arce-tender'
import { MANUAL_SOURCE } from '@/lib/opportunities/manual-add'
import {
  getDashboardScope,
  getPageContext,
  manageableCompanyIds,
  tryActiveCompanyScope,
} from '@/lib/authz/request-context'
import { ConsolidatedOpportunityList } from './consolidated-list'
import { scopedWhere } from '@/lib/authz/guards'
import { NoAccess } from '@/components/ui/no-access'
import { truncateAtWord } from '@/lib/format'
import { formatWallDate } from '@/lib/dates'
import { opportunityPedido, opportunityCallLabel } from '@/lib/opportunities/opportunity-labels'
import { loadPedidoItemNames } from '@/lib/opportunities/pedido-items'
import { isTerminalOpportunity } from '@/lib/opportunities/opportunity-status'
import { closingCellLabel, CLOSING_TONE_CLASS } from '@/lib/opportunities/closing-cell'
import {
  effectiveStatus,
  activeOpportunityWhere,
  closedOpportunityWhere,
  dismissedOpportunityWhere,
  closingThisWeekWhere,
} from '@/lib/opportunities/active'
import { closedRowStyle, CLOSED_TEXT } from '@/lib/opportunities/row-style'
import { cn } from '@/lib/cn'
import { withFallbackBuyers } from '@/lib/opportunities/buyer'

const PAGE_SIZE = 20

type SearchParams = { [key: string]: string | string[] | undefined }

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

/** Build a /oportunidades URL keeping the given (defined) params. */
function buildListHref(params: Record<string, string | undefined>): string {
  const sp = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value) sp.set(key, value)
  }
  const qs = sp.toString()
  return qs ? `/oportunidades?${qs}` : '/oportunidades'
}

function parseTab(value: string | undefined): OpportunityTab {
  return value === 'cerradas' || value === 'desestimadas' || value === 'todas' ? value : 'activas'
}

// Sub-filter statuses available in the Activas tab.
const ACTIVE_FILTER_STATUSES: OpportunityStatus[] = [
  OpportunityStatus.NUEVA,
  OpportunityStatus.PROCESANDO,
  OpportunityStatus.PENDIENTE_RESPUESTA,
  OpportunityStatus.OFERTADA,
]

export default async function OpportunitiesPage({
  searchParams,
}: {
  searchParams: SearchParams
}) {
  const ctx = await getPageContext()
  const dashboard = await getDashboardScope(ctx)
  const consolidated = dashboard?.scope.kind === 'all' ? dashboard.companies : null

  const tab = parseTab(firstValue(searchParams.tab))
  const minScoreParam = firstValue(searchParams.minScore)
  const categoryParam = firstValue(searchParams.category)
  const qParam = firstValue(searchParams.q)
  const pageParam = firstValue(searchParams.page)
  // Activas-only sub-filters (the tablero cards link here).
  const estadoParam = firstValue(searchParams.estado)
  const cierranEstaSemana = firstValue(searchParams.cierranEstaSemana) === 'true'
  const nuevasEstaSemana = firstValue(searchParams.nuevasEstaSemana) === 'true'
  const estadoFilter =
    tab === 'activas' && estadoParam && ACTIVE_FILTER_STATUSES.includes(estadoParam as OpportunityStatus)
      ? (estadoParam as OpportunityStatus)
      : undefined

  const ordenParam = firstValue(searchParams.orden)
  const minScore = minScoreParam ? Number(minScoreParam) : undefined
  const page = Math.max(1, Number(pageParam) || 1)
  const now = new Date()
  // Order: "cierre" = closing asc (nulls last, tie-break newest); "recientes" =
  // newest first. Default: cierre on Activas, recientes on the other tabs.
  const orden: 'cierre' | 'recientes' =
    ordenParam === 'cierre' || ordenParam === 'recientes'
      ? ordenParam
      : tab === 'activas'
        ? 'cierre'
        : 'recientes'
  // Params kept across tabs and in pagination.
  const empresaParam = firstValue(searchParams.empresa)
  const empresa = consolidated?.some((c) => c.id === empresaParam) ? empresaParam : undefined
  const sharedParams: Record<string, string | undefined> = {
    minScore: minScoreParam,
    category: categoryParam,
    q: qParam,
    orden: ordenParam,
    empresa,
  }
  const currentSearchParams: Record<string, string | undefined> = {
    ...sharedParams,
    tab,
    estado: estadoFilter,
    cierranEstaSemana: cierranEstaSemana ? 'true' : undefined,
    nuevasEstaSemana: nuevasEstaSemana ? 'true' : undefined,
  }

  // Clicking the "Cierra" header toggles the order.
  const cierraHref = buildListHref({
    ...currentSearchParams,
    orden: orden === 'cierre' ? 'recientes' : 'cierre',
    page: undefined,
  })

  // "Todas mis empresas": one row per tender across the companies in scope.
  if (consolidated) {
    return (
      <ConsolidatedOpportunityList
        companies={consolidated}
        manageable={await manageableCompanyIds(ctx, consolidated)}
        params={{
          tab,
          orden,
          page,
          pageSize: PAGE_SIZE,
          minScore: minScore !== undefined && !Number.isNaN(minScore) ? minScore : undefined,
          category: categoryParam,
          q: qParam,
          estado: estadoFilter,
          cierranEstaSemana,
          nuevasEstaSemana,
          empresa,
          sharedParams,
          currentSearchParams,
          cierraHref,
        }}
      />
    )
  }

  // Always the verified active company (selector or admin "ver como").
  const scope = await tryActiveCompanyScope(ctx, 'READ')
  if (!scope) return <NoAccess />

  const sevenDaysAgo = new Date(now)
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7)

  const base: Prisma.OpportunityWhereInput = scopedWhere(scope, { source: { not: 'onboarding' } })
  const tabWhere: Record<OpportunityTab, Prisma.OpportunityWhereInput> = {
    activas: activeOpportunityWhere(now),
    cerradas: closedOpportunityWhere(now),
    desestimadas: dismissedOpportunityWhere(),
    todas: {},
  }

  // AND-composed sub-conditions so their OR groups don't collide.
  const and: Prisma.OpportunityWhereInput[] = [tabWhere[tab]]
  if (estadoFilter) and.push({ status: estadoFilter })
  if (tab === 'activas' && cierranEstaSemana) and.push(closingThisWeekWhere(now))
  if (tab === 'activas' && nuevasEstaSemana) {
    and.push({ status: OpportunityStatus.NUEVA, createdAt: { gte: sevenDaysAgo } })
  }
  if (qParam) {
    and.push({
      OR: [
        { title: { contains: qParam, mode: 'insensitive' } },
        { organismo: { contains: qParam, mode: 'insensitive' } },
      ],
    })
  }

  const where: Prisma.OpportunityWhereInput = { ...base, AND: and }
  if (minScore !== undefined && !Number.isNaN(minScore)) where.score = { gte: minScore }
  if (categoryParam) where.category = categoryParam

  const orderBy: Prisma.OpportunityOrderByWithRelationInput[] =
    orden === 'cierre'
      ? [{ closingDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }]
      : [{ createdAt: 'desc' }]

  const [total, storedOpportunities, countActivas, countCerradas, countDesestimadas, countTodas] =
    await Promise.all([
      prisma.opportunity.count({ where }),
      prisma.opportunity.findMany({
        where,
        orderBy,
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
      }),
      prisma.opportunity.count({ where: { ...base, ...tabWhere.activas } }),
      prisma.opportunity.count({ where: { ...base, ...tabWhere.cerradas } }),
      prisma.opportunity.count({ where: { ...base, ...tabWhere.desestimadas } }),
      prisma.opportunity.count({ where: base }),
    ])

  // A missing organismo is taken from global_tenders / the raw feed (display only).
  const opportunities = await withFallbackBuyers(storedOpportunities)
  const pedidoItems = await loadPedidoItemNames(opportunities)
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  const counts: Record<OpportunityTab, number> = {
    activas: countActivas,
    cerradas: countCerradas,
    desestimadas: countDesestimadas,
    todas: countTodas,
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="text-[22px] font-semibold tracking-[-0.3px] text-[#0c1e3c]">Oportunidades</h1>
        <span className="rounded-full bg-[#e0f2fe] px-2.5 py-0.5 text-sm font-medium text-[#0e7490]">
          {total}
        </span>
        <div className="ml-auto">
          <AddArceTender />
        </div>
      </header>

      <OpportunityTabs current={tab} counts={counts} keep={sharedParams} />
      <OpportunitiesFilters tab={tab} />

      <Card className="overflow-hidden">
        {opportunities.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-[#6b7280]">
            No hay oportunidades que coincidan con los filtros.
          </p>
        ) : (
          <Table>
            <THead>
              <Tr>
                <Th>
                  <Link href={cierraHref} className="inline-flex items-center gap-1 hover:text-[#0e7490]">
                    Cierra
                    <span aria-hidden>{orden === 'cierre' ? '↑' : '↕'}</span>
                  </Link>
                </Th>
                <Th>Pedido</Th>
                <Th>Organismo</Th>
                <Th>Categoría</Th>
                <Th>Puntaje</Th>
                <Th>Estado</Th>
              </Tr>
            </THead>
            <TBody>
              {opportunities.map((opp) => {
                const effective = effectiveStatus(opp, now)
                const closed = effective === OpportunityStatus.CERRADA
                const rowStyle = closedRowStyle(closed)
                const pedido = opportunityPedido(opp, pedidoItems.get(opp.id))
                const call = opportunityCallLabel(opp, { shortType: true })
                const cierra = closingCellLabel(opp.closingDate, now, { terminal: isTerminalOpportunity(opp) })
                return (
                  <ClickableRow key={opp.id} href={`/oportunidades/${opp.id}`} className={rowStyle.row}>
                    <Td
                      className="whitespace-nowrap"
                      title={
                        opp.publicationDate
                          ? `Publicada el ${formatWallDate(opp.publicationDate)}`
                          : undefined
                      }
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
                      <div
                        className={cn('font-medium', closed ? CLOSED_TEXT : 'text-[#0c1e3c]')}
                        title={pedido.text !== pedido.full ? pedido.full : undefined}
                      >
                        {pedido.text}
                      </div>
                      {(call || opp.source === MANUAL_SOURCE) && (
                        <div className={cn('mt-0.5 flex flex-wrap items-center gap-1.5 text-xs', closed ? CLOSED_TEXT : 'text-[#94a3b8]')}>
                          {call && <span>{call}</span>}
                          {opp.source === MANUAL_SOURCE && <ManualOriginBadge />}
                        </div>
                      )}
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
                      <div className="flex items-center gap-2">
                        <StatusBadge status={effective} outcome={opp.outcome} muted={closed} />
                        <OpportunityRowActions id={opp.id} effectiveStatus={effective} />
                      </div>
                    </Td>
                  </ClickableRow>
                )
              })}
            </TBody>
          </Table>
        )}
      </Card>

      <Pagination
        basePath="/oportunidades"
        currentPage={page}
        totalPages={totalPages}
        searchParams={currentSearchParams}
      />
    </div>
  )
}
