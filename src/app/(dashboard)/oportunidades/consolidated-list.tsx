import Link from 'next/link'
import { UnknownClosing } from '@/components/opportunity/unknown-closing'
import { OpportunityStatus } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import type { CompanyOption } from '@/lib/authz/context-core'
import { Card } from '@/components/ui/card'
import { Table, THead, TBody, Tr, Th, Td } from '@/components/ui/table'
import { ClickableRow } from '@/components/ui/clickable-row'
import { ScoreBadge } from '@/components/ui/score-badge'
import { CategoryBadge } from '@/components/ui/category-badge'
import { StatusBadge } from '@/components/ui/status-badge'
import { Pagination } from '@/components/ui/pagination'
import { OpportunitiesFilters } from '@/components/opportunities-filters'
import { OpportunityTabs, type OpportunityTab } from '@/components/opportunity/opportunity-tabs'
import { ConsolidatedRowActions } from '@/components/opportunity/consolidated-row-actions'
import { CompanyBadge, CompanyBadges } from '@/components/company/company-badge'
import { truncateAtWord } from '@/lib/format'
import { formatWallDate } from '@/lib/dates'
import { opportunityPedido, opportunityCallLabel } from '@/lib/opportunities/opportunity-labels'
import { ManualOriginBadge } from '@/components/opportunity/add-arce-tender'
import { MANUAL_SOURCE } from '@/lib/opportunities/manual-add'
import { loadPedidoItemNames } from '@/lib/opportunities/pedido-items'
import { isTerminalOpportunity } from '@/lib/opportunities/opportunity-status'
import { closingCellLabel, CLOSING_TONE_CLASS } from '@/lib/opportunities/closing-cell'
import { effectiveStatus } from '@/lib/opportunities/active'
import {
  allOf,
  consolidatedListing,
  rowFilters,
  type RowPredicate,
  type TenderRow,
} from '@/lib/opportunities/consolidated'
import { closedRowStyle, CLOSED_TEXT } from '@/lib/opportunities/row-style'
import { cn } from '@/lib/cn'
import { withFallbackBuyers } from '@/lib/opportunities/buyer'

// /oportunidades under "Todas mis empresas" (M6). The same tabs, filters and
// order as the single-company list, one row per TENDER (ARCE id) with a badge
// and a status chip per company. Counts are DISTINCT tenders
// (lib/opportunities/consolidated.ts). Two queries: light rows of every company
// in scope (companyId IN …), then the full rows of the page.

export interface ConsolidatedListParams {
  tab: OpportunityTab
  orden: 'cierre' | 'recientes'
  page: number
  pageSize: number
  minScore?: number
  category?: string
  q?: string
  estado?: OpportunityStatus
  cierranEstaSemana: boolean
  nuevasEstaSemana: boolean
  /** Validated against the scope by the caller (undefined = all). */
  empresa?: string
  /** URL params kept across tabs / in pagination. */
  sharedParams: Record<string, string | undefined>
  currentSearchParams: Record<string, string | undefined>
  cierraHref: string
}

type LightRow = TenderRow & { title: string; organismo: string | null }

export async function ConsolidatedOpportunityList({
  companies,
  manageable,
  params,
}: {
  /** The verified companies in scope (getDashboardScope), in selector order. */
  companies: CompanyOption[]
  /** Companies whose rows may be acted on (manageableCompanyIds). */
  manageable: Set<string>
  params: ConsolidatedListParams
}) {
  const now = new Date()
  const companyIds = companies.map((c) => c.id)
  const order = new Map(companyIds.map((id, i) => [id, i]))
  const nameOf = new Map(companies.map((c) => [c.id, c.name]))

  const light = await prisma.opportunity.findMany({
    where: { companyId: { in: companyIds }, source: { not: 'onboarding' } },
    select: {
      id: true,
      opportunityId: true,
      companyId: true,
      status: true,
      closingDate: true,
      createdAt: true,
      score: true,
      category: true,
      title: true,
      organismo: true,
    },
  })
  // Badges in the selector's order, so "the first company" is stable.
  light.sort((a, b) => (order.get(a.companyId) ?? 0) - (order.get(b.companyId) ?? 0))

  const q = params.q?.toLocaleLowerCase('es')
  const textFilter: RowPredicate<LightRow> | undefined = q
    ? (r) => r.title.toLocaleLowerCase('es').includes(q) || (r.organismo ?? '').toLocaleLowerCase('es').includes(q)
    : undefined
  const activas = params.tab === 'activas'
  const filter = allOf<LightRow>(
    params.minScore !== undefined ? rowFilters.minScore(params.minScore) : undefined,
    params.category ? rowFilters.category(params.category) : undefined,
    activas && params.estado ? rowFilters.status(params.estado) : undefined,
    activas && params.cierranEstaSemana ? rowFilters.closingThisWeek(now) : undefined,
    activas && params.nuevasEstaSemana ? rowFilters.newThisWeek(now) : undefined,
    textFilter
  )

  const { counts, total, pageGroups } = consolidatedListing(light, {
    tab: params.tab,
    now,
    orden: params.orden,
    page: params.page,
    pageSize: params.pageSize,
    scope: params.empresa ? rowFilters.company(params.empresa) : undefined,
    filter,
  })

  const pageIds = pageGroups.flatMap((g) => g.rows.map((r) => r.id))
  const full = pageIds.length
    ? await prisma.opportunity.findMany({ where: { id: { in: pageIds }, companyId: { in: companyIds } } })
    : []
  // A missing organismo is taken from global_tenders / the raw feed (display only).
  const byId = new Map((await withFallbackBuyers(full)).map((o) => [o.id, o]))
  const pedidoItems = await loadPedidoItemNames(full)
  const totalPages = Math.max(1, Math.ceil(total / params.pageSize))

  return (
    <div className="space-y-6">
      <header className="flex items-center gap-3">
        <h1 className="text-[22px] font-semibold tracking-[-0.3px] text-[#0c1e3c]">Oportunidades</h1>
        <span className="rounded-full bg-[#e0f2fe] px-2.5 py-0.5 text-sm font-medium text-[#0e7490]">{total}</span>
        <span className="text-xs text-[#64748b]">Todas mis empresas · cada licitación cuenta una vez</span>
      </header>

      <OpportunityTabs current={params.tab} counts={counts} keep={params.sharedParams} />
      <OpportunitiesFilters tab={params.tab} companies={companies.map((c) => ({ id: c.id, name: c.name }))} />

      <Card className="overflow-hidden">
        {pageGroups.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-[#6b7280]">
            No hay oportunidades que coincidan con los filtros.
          </p>
        ) : (
          <Table>
            <THead>
              <Tr>
                <Th>
                  <Link href={params.cierraHref} className="inline-flex items-center gap-1 hover:text-[#0e7490]">
                    Cierra
                    <span aria-hidden>{params.orden === 'cierre' ? '↑' : '↕'}</span>
                  </Link>
                </Th>
                <Th>Pedido</Th>
                <Th>Empresa</Th>
                <Th>Organismo</Th>
                <Th>Categoría</Th>
                <Th>Puntaje</Th>
                <Th>Estado</Th>
              </Tr>
            </THead>
            <TBody>
              {pageGroups.map((group) => {
                const rows = group.rows.map((r) => byId.get(r.id)).filter((o) => o !== undefined)
                const first = rows[0]
                if (!first) return null
                const closed = group.tab === 'cerradas'
                const rowStyle = closedRowStyle(closed)
                const pedido = opportunityPedido(first, pedidoItems.get(first.id))
                const call = opportunityCallLabel(first, { shortType: true })
                const cierra = closingCellLabel(first.closingDate, now, { terminal: isTerminalOpportunity(first) })
                const score = Math.max(...rows.map((o) => o.score))
                return (
                  <ClickableRow
                    key={group.key}
                    href={`/oportunidades/${first.id}`}
                    className={rowStyle.row}
                  >
                    <Td
                      className="whitespace-nowrap"
                      title={first.publicationDate ? `Publicada el ${formatWallDate(first.publicationDate)}` : undefined}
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
                            <div className={cn('text-[11px]', CLOSING_TONE_CLASS[cierra.tone])}>{cierra.secondary}</div>
                          )}
                        </div>
                      )}
                    </Td>
                    <Td className="max-w-[380px]">
                      <div
                        className={cn('font-medium', closed ? CLOSED_TEXT : 'text-[#0c1e3c]')}
                        title={pedido.text !== pedido.full ? pedido.full : undefined}
                      >
                        {pedido.text}
                      </div>
                      {(call || rows.some((o) => o.source === MANUAL_SOURCE)) && (
                        <div className={cn('mt-0.5 flex flex-wrap items-center gap-1.5 text-xs', closed ? CLOSED_TEXT : 'text-[#94a3b8]')}>
                          {call && <span>{call}</span>}
                          {rows.some((o) => o.source === MANUAL_SOURCE) && <ManualOriginBadge />}
                        </div>
                      )}
                    </Td>
                    <Td>
                      <CompanyBadges names={rows.map((o) => nameOf.get(o.companyId) ?? '—')} />
                    </Td>
                    <Td
                      className={cn('max-w-[160px] truncate text-xs', closed ? CLOSED_TEXT : 'text-[#6b7280]')}
                      title={first.organismo ?? undefined}
                    >
                      {truncateAtWord(first.organismo ?? '—', 26)}
                    </Td>
                    <Td>
                      <CategoryBadge category={first.category} muted={closed} />
                    </Td>
                    <Td>
                      <ScoreBadge score={score} muted={closed} />
                    </Td>
                    <Td>
                      <div className="flex items-center gap-2">
                        {rows.length === 1 ? (
                          <StatusBadge
                            status={effectiveStatus(first, now)}
                            outcome={first.outcome}
                            muted={closed}
                          />
                        ) : (
                          <ul className="space-y-1">
                            {rows.map((o) => (
                              <li key={o.id} className="flex items-center gap-1.5">
                                <CompanyBadge name={nameOf.get(o.companyId) ?? '—'} className="max-w-[90px]" />
                                <StatusBadge
                                  status={effectiveStatus(o, now)}
                                  outcome={o.outcome}
                                  muted={effectiveStatus(o, now) === OpportunityStatus.CERRADA}
                                />
                              </li>
                            ))}
                          </ul>
                        )}
                        <ConsolidatedRowActions
                          entries={rows.map((o) => ({
                            id: o.id,
                            companyName: nameOf.get(o.companyId) ?? '—',
                            effectiveStatus: effectiveStatus(o, now),
                            canManage: manageable.has(o.companyId),
                          }))}
                        />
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
        currentPage={params.page}
        totalPages={totalPages}
        searchParams={params.currentSearchParams}
      />
    </div>
  )
}
