import { prisma } from '@/lib/db/prisma'
import { Card } from '@/components/ui/card'
import { Pagination } from '@/components/ui/pagination'
import { RunPipelineButton } from '@/components/run-pipeline-button'
import { RunsTable, type RunRowData } from '@/components/runs/runs-table'
import { getDashboardScope, getPageContext, tryActiveCompanyScope } from '@/lib/authz/request-context'
import { SingleCompanyPicker } from '@/components/company/single-company-picker'
import { scopedWhere } from '@/lib/authz/guards'
import { NoAccess } from '@/components/ui/no-access'
import { deriveRunType, runFunnelStages, RUN_TYPE_LABEL } from '@/lib/runs/run-display'

const PAGE_SIZE = 20

type SearchParams = { [key: string]: string | string[] | undefined }

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

export default async function RunsPage({
  searchParams,
}: {
  searchParams: SearchParams
}) {
  const ctx = await getPageContext()
  // "Todas mis empresas": until the consolidated view exists, pick one company.
  const dashboard = await getDashboardScope(ctx)
  if (dashboard?.scope.kind === 'all') {
    return (
      <SingleCompanyPicker
        companies={dashboard.companies.map((c) => ({ id: c.id, name: c.name }))}
        hint="Elegí la empresa que querés ver."
      />
    )
  }

  // Always the verified active company (selector or admin "ver como").
  const scope = await tryActiveCompanyScope(ctx, 'READ')
  if (!scope) return <NoAccess />

  const page = Math.max(1, Number(firstValue(searchParams.page)) || 1)

  const [total, runs] = await Promise.all([
    prisma.run.count({ where: scopedWhere(scope) }),
    prisma.run.findMany({
      where: scopedWhere(scope),
      orderBy: { startedAt: 'desc' },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
  ])

  // "Ya conocidos" (duplicados) is not a Run column — count the run's duplicate raw
  // publications in one grouped query for the whole page (no N+1).
  const duplicateGroups =
    runs.length > 0
      ? await prisma.rawPublication.groupBy({
          by: ['runId'],
          where: { runId: { in: runs.map((r) => r.id) }, filterResult: 'duplicado' },
          _count: { _all: true },
        })
      : []
  const duplicatesByRun = new Map(duplicateGroups.map((g) => [g.runId, g._count._all]))

  const rows: RunRowData[] = runs.map((run) => ({
    id: run.id,
    startedAt: run.startedAt.toISOString(),
    finishedAt: run.finishedAt ? run.finishedAt.toISOString() : null,
    status: run.status,
    typeLabel: RUN_TYPE_LABEL[deriveRunType(run)],
    newInPeriod: run.itemsAfterDateFilter,
    saved: run.opportunitiesSaved,
    funnel: runFunnelStages(run, { duplicates: duplicatesByRun.get(run.id) ?? 0 }),
  }))

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <div className="space-y-6">
      <header className="flex items-center justify-between">
        <h1 className="text-[22px] font-semibold tracking-[-0.3px] text-[#0c1e3c]">
          Historial de ejecuciones
        </h1>
        <RunPipelineButton label="Correr la criba ahora" />
      </header>

      <Card className="overflow-hidden">
        {runs.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-[#6b7280]">
            Todavía no hay ejecuciones.
          </p>
        ) : (
          <RunsTable runs={rows} />
        )}
      </Card>

      <Pagination
        basePath="/ejecuciones"
        currentPage={page}
        totalPages={totalPages}
        searchParams={{}}
      />
    </div>
  )
}
