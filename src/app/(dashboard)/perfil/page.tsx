import { prisma } from '@/lib/db/prisma'
import { getPageContext, tryActiveCompanyScope } from '@/lib/authz/request-context'
import { NoAccess } from '@/components/ui/no-access'
import {
  CompanyForms,
  type SearchProfileValues,
  type ProposalDataValues,
} from '@/components/config/company-forms'

const DEFAULT_PRIMARY = '#0c1e3c'
const DEFAULT_SECONDARY = '#06b6d4'

type SearchParams = { [key: string]: string | string[] | undefined }

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

export default async function ProfilePage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await getPageContext()
  // Readable with READ; saving needs MANAGE (the forms are disabled read-only and
  // updateCompanyProfile re-checks MANAGE_COMPANY on the server).
  const scope = await tryActiveCompanyScope(ctx, 'READ')
  if (!scope) return <NoAccess />

  const [profile, company] = await Promise.all([
    prisma.companyProfile.findUnique({ where: { companyId: scope.companyId } }),
    prisma.companyConfig.findUnique({ where: { id: scope.companyId } }),
  ])

  // "Perfil de búsqueda" feeds the screening (lives on CompanyConfig).
  const initialSearch: SearchProfileValues = {
    description: company?.description ?? '',
    capabilities: company?.capabilities ?? [],
    relevantKeywords: company?.relevantKeywords ?? [],
  }

  // "Datos para propuestas" (CompanyProfile) — empty-safe for companies that never
  // filled it in (e.g. Dobarro), so the form renders with blank values, no errors.
  const initialProposal: ProposalDataValues = {
    legalName: profile?.legalName ?? '',
    rut: profile?.rut ?? '',
    isPyme: profile?.isPyme ?? false,
    logoUrl: profile?.logoUrl ?? '',
    brandColorPrimary: profile?.brandColorPrimary ?? DEFAULT_PRIMARY,
    brandColorSecondary: profile?.brandColorSecondary ?? DEFAULT_SECONDARY,
    longDescription: profile?.longDescription ?? '',
    founded: profile?.founded ?? '',
    teamSize: profile?.teamSize ?? '',
    caseStudies: profile?.caseStudies ?? '',
    certifications: profile?.certifications ?? '',
    differentiators: profile?.differentiators ?? '',
    proposalTemplate: profile?.proposalTemplate ?? '',
  }

  const initialTab = firstValue(searchParams.tab) === 'propuestas' ? 'propuestas' : 'busqueda'

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-[22px] font-semibold tracking-[-0.3px] text-[#0c1e3c]">Mi empresa</h1>
        <p className="text-sm text-[#6b7280]">
          El perfil de búsqueda alimenta la criba; los datos para propuestas se usan al generar
          propuestas comerciales.
        </p>
      </header>

      <CompanyForms
        initialSearch={initialSearch}
        initialProposal={initialProposal}
        initialTab={initialTab}
      />
    </div>
  )
}
