import { redirect } from 'next/navigation'
import { OpportunityStatus, Prisma } from '@prisma/client'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db/prisma'
import { Card } from '@/components/ui/card'
import { Table, THead, TBody, Tr, Th, Td } from '@/components/ui/table'
import { ClickableRow } from '@/components/ui/clickable-row'
import { ScoreBadge } from '@/components/ui/score-badge'
import { CategoryBadge } from '@/components/ui/category-badge'
import { Pagination } from '@/components/ui/pagination'
import { OpportunitiesFilters } from '@/components/opportunities-filters'
import { StatusSelect } from '@/components/status-select'
import { ClosedBadge } from '@/components/opportunity/closed-badge'
import { getEffectiveCompanyId } from '@/lib/tenant'
import { formatDateDMY, truncate } from '@/lib/format'
import { opportunityPedido, opportunityCallLabel } from '@/lib/opportunities/opportunity-labels'
import { loadPedidoItemNames } from '@/lib/opportunities/pedido-items'
import {
  activeOpportunityWhere,
  closingThisWeekWhere,
  isOpportunityClosed,
} from '@/lib/opportunities/active'
import { closedRowStyle, CLOSED_TEXT } from '@/lib/opportunities/row-style'
import { cn } from '@/lib/cn'

const PAGE_SIZE = 20

type SearchParams = { [key: string]: string | string[] | undefined }

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

function parseStatuses(value: string | undefined): OpportunityStatus[] {
  if (!value) return []
  const valid = new Set(Object.values(OpportunityStatus))
  return value
    .split(',')
    .filter((s): s is OpportunityStatus => valid.has(s as OpportunityStatus))
}

export default async function OpportunitiesPage({
  searchParams,
}: {
  searchParams: SearchParams
}) {
  const session = await auth()
  if (!session) redirect('/login')

  const companyIdParam = firstValue(searchParams.companyId)
  const companyId = getEffectiveCompanyId(session, companyIdParam)

  const statusParam = firstValue(searchParams.status)
  const minScoreParam = firstValue(searchParams.minScore)
  const categoryParam = firstValue(searchParams.category)
  const qParam = firstValue(searchParams.q)
  const pageParam = firstValue(searchParams.page)
  // Dashboard card shortcuts. Each uses the SAME helper/rule as its tablero card
  // counter, so the list and the card number return the same set 1:1.
  const estadoParam = firstValue(searchParams.estado)
  const cierranEstaSemana = firstValue(searchParams.cierranEstaSemana) === 'true'
  const nuevasEstaSemana = firstValue(searchParams.nuevasEstaSemana) === 'true'

  const statuses = parseStatuses(statusParam)
  const minScore = minScoreParam ? Number(minScoreParam) : undefined
  const page = Math.max(1, Number(pageParam) || 1)
  const now = new Date()
  const sevenDaysAgo = new Date(now)
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7)

  // Exclude onboarding calibration items — they are never real opportunities.
  const where: Prisma.OpportunityWhereInput = { companyId, source: { not: 'onboarding' } }
  // AND-composed sub-conditions (OR groups) so they don't collide with each other
  // or with the text search's own OR.
  const and: Prisma.OpportunityWhereInput[] = []

  // Status: the filter chips (?status=…) win; otherwise a dashboard shortcut.
  if (statuses.length > 0) {
    where.status = { in: statuses }
  } else if (estadoParam === 'activas') {
    // Same as the "Oportunidades activas" card: worked statuses stay, NUEVA with a
    // past closing drops, inactive excluded.
    and.push(activeOpportunityWhere(now))
  } else if (cierranEstaSemana) {
    // Same as the "Cierran esta semana" card.
    and.push(closingThisWeekWhere(now))
  } else if (nuevasEstaSemana) {
    // Same as the "Nuevas esta semana" card: NUEVA created in the last 7 days.
    where.status = OpportunityStatus.NUEVA
    where.createdAt = { gte: sevenDaysAgo }
  } else if (estadoParam && Object.values(OpportunityStatus).includes(estadoParam as OpportunityStatus)) {
    where.status = estadoParam as OpportunityStatus
  }

  if (minScore !== undefined && !Number.isNaN(minScore)) where.score = { gte: minScore }
  if (categoryParam) where.category = categoryParam
  if (qParam) {
    and.push({
      OR: [
        { title: { contains: qParam, mode: 'insensitive' } },
        { organismo: { contains: qParam, mode: 'insensitive' } },
      ],
    })
  }
  if (and.length > 0) where.AND = and

  const [total, opportunities] = await Promise.all([
    prisma.opportunity.count({ where }),
    prisma.opportunity.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
  ])

  const pedidoItems = await loadPedidoItemNames(opportunities)
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  const currentSearchParams: Record<string, string | undefined> = {
    status: statusParam,
    minScore: minScoreParam,
    category: categoryParam,
    q: qParam,
    companyId: companyIdParam,
    estado: estadoParam,
    cierranEstaSemana: cierranEstaSemana ? 'true' : undefined,
    nuevasEstaSemana: nuevasEstaSemana ? 'true' : undefined,
  }

  return (
    <div className="space-y-6">
      <header className="flex items-center gap-3">
        <h1 className="text-[22px] font-semibold tracking-[-0.3px] text-[#0c1e3c]">
          Oportunidades
        </h1>
        <span className="rounded-full bg-[#e0f2fe] px-2.5 py-0.5 text-sm font-medium text-[#0e7490]">
          {total}
        </span>
      </header>

      <OpportunitiesFilters />

      <Card className="overflow-hidden">
        {opportunities.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-[#6b7280]">
            No hay oportunidades que coincidan con los filtros.
          </p>
        ) : (
          <Table>
            <THead>
              <Tr>
                <Th>Fecha</Th>
                <Th>Pedido</Th>
                <Th>Organismo</Th>
                <Th>Categoría</Th>
                <Th>Puntaje</Th>
                <Th>Estado</Th>
              </Tr>
            </THead>
            <TBody>
              {opportunities.map((opp) => {
                const closed = isOpportunityClosed(opp.closingDate, now)
                const rowStyle = closedRowStyle(closed)
                const pedido = opportunityPedido(opp, pedidoItems.get(opp.id))
                const call = opportunityCallLabel(opp, { shortType: true })
                return (
                  <ClickableRow key={opp.id} href={`/oportunidades/${opp.id}`} className={rowStyle.row}>
                    <Td className={cn('whitespace-nowrap', closed ? CLOSED_TEXT : 'text-[#6b7280]')}>
                      {formatDateDMY(opp.publicationDate)}
                    </Td>
                    <Td className="max-w-[420px]">
                      <div
                        className={cn('font-medium', closed ? CLOSED_TEXT : 'text-[#0c1e3c]')}
                        title={pedido.full}
                      >
                        {pedido.text}
                      </div>
                      {call && (
                        <div className={cn('mt-0.5 text-xs', closed ? CLOSED_TEXT : 'text-[#94a3b8]')}>
                          {call}
                        </div>
                      )}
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
                        <StatusSelect id={opp.id} status={opp.status} />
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

      <Pagination
        basePath="/oportunidades"
        currentPage={page}
        totalPages={totalPages}
        searchParams={currentSearchParams}
      />
    </div>
  )
}
