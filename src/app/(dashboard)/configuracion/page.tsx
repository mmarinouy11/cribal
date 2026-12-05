import { redirect } from 'next/navigation'
import { prisma } from '@/lib/db/prisma'
import { getDashboardScope, getPageContext, tryActiveCompanyScope } from '@/lib/authz/request-context'
import { SingleCompanyPicker } from '@/components/company/single-company-picker'
import { NoAccess } from '@/components/ui/no-access'
import { ConfigForm, type ConfigFormValues } from '@/components/config/config-form'

export default async function ConfigurationPage() {
  const ctx = await getPageContext()
  // "Todas mis empresas": this page needs one company — let the user pick it.
  const dashboard = await getDashboardScope(ctx)
  if (dashboard?.scope.kind === 'all') {
    return (
      <SingleCompanyPicker
        companies={dashboard.companies.map((c) => ({ id: c.id, name: c.name }))}
        hint="La configuración del sistema es de cada empresa."
      />
    )
  }
  // Readable with READ; saving needs MANAGE (the form is disabled read-only and
  // updateCompanyConfig re-checks MANAGE_COMPANY on the server).
  const scope = await tryActiveCompanyScope(ctx, 'READ')
  if (!scope) return <NoAccess />

  const [company, profile] = await Promise.all([
    prisma.companyConfig.findUnique({ where: { id: scope.companyId } }),
    prisma.companyProfile.findUnique({ where: { companyId: scope.companyId } }),
  ])
  if (!company) redirect('/login')

  const initial: ConfigFormValues = {
    notificationEmails: company.notificationEmails,
    minimumScore: company.minimumScore,
    lookbackDays: company.lookbackDays,
    rssFeeds: company.rssFeeds,
    excludedKeywords: company.excludedKeywords,
    excludedProducts: company.excludedProducts,
    customAiPrompt: company.customAiPrompt ?? '',
    emailOnlyWhenRelevant: company.emailOnlyWhenRelevant,
  }

  // The AI-regenerate infers feeds and filters from the company profile.
  const regenContext = {
    companyName: company.companyName,
    description: profile?.longDescription || company.description || '',
    capabilities: company.capabilities,
  }

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-[22px] font-semibold tracking-[-0.3px] text-[#0c1e3c]">
          Configuración del sistema
        </h1>
        <p className="text-sm text-[#6b7280]">
          Ajustá los parámetros de la criba de {company.companyName}.
        </p>
      </header>

      <ConfigForm
        initial={initial}
        lastSuccessfulRunAt={company.lastSuccessfulRunAt}
        regenContext={regenContext}
      />
    </div>
  )
}
