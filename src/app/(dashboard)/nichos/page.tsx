import {
  Prisma,
  NicheCategory,
  NicheStatus,
  FailureType,
  type Niche,
  type FailedTender,
} from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import {
  getDashboardScope,
  getPageContext,
  manageableCompanyIds,
  tryActiveCompanyScope,
} from '@/lib/authz/request-context'
import { CanManageProvider } from '@/components/company/read-only-context'
import { CompanyBadge } from '@/components/company/company-badge'
import { scopedWhere } from '@/lib/authz/guards'
import { NoAccess } from '@/components/ui/no-access'
import { Card } from '@/components/ui/card'
import { NicheFilters } from '@/components/niche/niche-filters'
import { NicheCard } from '@/components/niche/niche-card'
import { NicheCategoryBadge, FailureTypeTag } from '@/components/niche/niche-badges'
import { computeNicheScore } from '@/lib/niche-score'

type SearchParams = { [key: string]: string | string[] | undefined }

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

// ADYACENTE ranks before NUCLEO on a score tie: it is what the user cannot find
// through any other channel.
const CATEGORY_RANK: Record<NicheCategory, number> = { ADYACENTE: 0, NUCLEO: 1, FUERA: 2 }

function isValidEnum<T extends Record<string, string>>(
  enumObj: T,
  value: string | undefined
): value is T[keyof T] {
  return value !== undefined && Object.values(enumObj).includes(value)
}

export default async function NichesPage({
  searchParams,
}: {
  searchParams: SearchParams
}) {
  const ctx = await getPageContext()
  // "Todas mis empresas" (M6): niches of every company in scope (a niche belongs
  // to one company, so there is nothing to group), with a company badge and an
  // Empresa filter validated against the scope.
  const dashboard = await getDashboardScope(ctx)
  const consolidated = dashboard?.scope.kind === 'all' ? dashboard.companies : null
  let companyWhere: { companyId: string | { in: string[] } }
  if (consolidated) {
    const empresa = firstValue(searchParams.empresa)
    const picked = consolidated.find((c) => c.id === empresa)
    companyWhere = { companyId: picked ? picked.id : { in: consolidated.map((c) => c.id) } }
  } else {
    const scope = await tryActiveCompanyScope(ctx, 'READ')
    if (!scope) return <NoAccess />
    companyWhere = scopedWhere(scope)
  }
  const nameOf = new Map((consolidated ?? []).map((c) => [c.id, c.name]))
  const manageable = consolidated ? await manageableCompanyIds(ctx, consolidated) : null

  const minScoreParam = firstValue(searchParams.minScore)
  const minScore = minScoreParam ? Number(minScoreParam) : null
  const category = firstValue(searchParams.category)
  const failureType = firstValue(searchParams.failureType)
  const status = firstValue(searchParams.status)
  const organismo = firstValue(searchParams.organismo)

  // Category=FUERA is an audit view: it lists the discarded failures (which never
  // become niches) so the user can spot misclassifications.
  const isFueraAudit = category === NicheCategory.FUERA

  let ranked: { niche: Niche; score: number }[] = []
  let discarded: FailedTender[] = []

  if (isFueraAudit) {
    const fWhere: Prisma.FailedTenderWhereInput = { ...companyWhere, nicheCategory: NicheCategory.FUERA }
    if (isValidEnum(FailureType, failureType)) fWhere.failureType = failureType
    if (organismo) fWhere.organismo = { contains: organismo, mode: 'insensitive' }
    discarded = await prisma.failedTender.findMany({
      where: fWhere,
      orderBy: { publicationDate: 'desc' },
      take: 200,
    })
  } else {
    const where: Prisma.NicheWhereInput = { ...companyWhere }
    if (category === NicheCategory.NUCLEO || category === NicheCategory.ADYACENTE) {
      where.category = category
    }
    if (isValidEnum(NicheStatus, status)) {
      where.status = status
    } else {
      // By default hide discarded/archived niches; a status filter overrides this.
      where.status = { notIn: [NicheStatus.DESCARTADO, NicheStatus.ARCHIVADO] }
    }
    if (isValidEnum(FailureType, failureType)) {
      if (failureType === FailureType.DESIERTA) where.desiertaCount = { gt: 0 }
      else where.rechazadaCount = { gt: 0 }
    }
    if (organismo) where.organismo = { contains: organismo, mode: 'insensitive' }

    const niches = await prisma.niche.findMany({ where })

    // Compute the single 0-10 puntaje, apply the minimum-score filter, and sort:
    // puntaje desc → category (adyacente first) → lastFailureAt desc.
    ranked = niches
      .map((niche) => ({ niche, score: computeNicheScore(niche) }))
      .filter((r) => minScore === null || Number.isNaN(minScore) || r.score >= minScore)
      .sort((a, b) => {
        if (a.score !== b.score) return b.score - a.score
        if (CATEGORY_RANK[a.niche.category] !== CATEGORY_RANK[b.niche.category]) {
          return CATEGORY_RANK[a.niche.category] - CATEGORY_RANK[b.niche.category]
        }
        return b.niche.lastFailureAt.getTime() - a.niche.lastFailureAt.getTime()
      })
  }

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-[22px] font-semibold tracking-[-0.3px] text-[#0c1e3c]">
          Nichos de oportunidad
        </h1>
        <p className="max-w-3xl text-[13px] text-[#6b7280]">
          Licitaciones que quedaron desiertas o cuyas ofertas fueron rechazadas. Demanda estatal
          insatisfecha, incluyendo rubros donde tu empresa todavía no opera.
        </p>
      </header>

      <NicheFilters companies={consolidated?.map((c) => ({ id: c.id, name: c.name }))} />

      {isFueraAudit ? (
        <div className="space-y-4">
          <p className="rounded-lg border border-[#e0f2fe] bg-[#f8fafc] px-4 py-3 text-[13px] text-[#6b7280]">
            Fallos descartados por la IA como fuera del alcance de la empresa. No generan nichos;
            se listan para auditar posibles errores de clasificación.
          </p>
          {discarded.length === 0 ? (
            <Card>
              <p className="px-5 py-12 text-center text-sm text-[#6b7280]">
                No hay fallos descartados.
              </p>
            </Card>
          ) : (
            discarded.map((failure) => (
              <div
                key={failure.id}
                className="rounded-xl border border-[#e0f2fe] bg-white p-5 shadow-sm"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="flex flex-wrap items-center gap-2">
                    {consolidated && <CompanyBadge name={nameOf.get(failure.companyId) ?? '—'} />}
                    <NicheCategoryBadge category="FUERA" />
                    <FailureTypeTag type={failure.failureType} count={1} />
                  </div>
                  <span className="shrink-0 text-sm font-semibold text-[#6b7280]">
                    Puntaje {failure.fitScore}/10
                  </span>
                </div>
                <h2 className="mt-3 font-medium text-[#0c1e3c]">{failure.title}</h2>
                {failure.organismo && (
                  <p className="mt-1 text-sm text-[#6b7280]">{failure.organismo}</p>
                )}
                {failure.fitReason && (
                  <p className="mt-2 text-sm text-[#334155]">{failure.fitReason}</p>
                )}
                <div className="mt-3">
                  <a
                    href={failure.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[13px] font-medium text-[#0e7490] hover:underline"
                  >
                    Ver en ARCE →
                  </a>
                </div>
              </div>
            ))
          )}
        </div>
      ) : ranked.length === 0 ? (
        <Card>
          <p className="px-5 py-12 text-center text-sm text-[#6b7280]">
            {minScore !== null
              ? 'Ningún nicho alcanza ese puntaje mínimo.'
              : 'Todavía no detectamos nichos. La criba los busca en cada ejecución.'}
          </p>
        </Card>
      ) : (
        <div className="space-y-3">
          {ranked.map(({ niche, score }) =>
            manageable ? (
              <CanManageProvider key={niche.id} value={manageable.has(niche.companyId)}>
                <NicheCard niche={niche} score={score} companyName={nameOf.get(niche.companyId)} />
              </CanManageProvider>
            ) : (
              <NicheCard key={niche.id} niche={niche} score={score} />
            )
          )}
        </div>
      )}
    </div>
  )
}
