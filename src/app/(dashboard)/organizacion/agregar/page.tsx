import Link from 'next/link'
import { prisma } from '@/lib/db/prisma'
import { getActiveOrganization, getPageContext } from '@/lib/authz/request-context'
import { canAddCompany, COMPANY_LIMIT_MESSAGE, upgradeOfferText } from '@/lib/plans'
import { NoAccess } from '@/components/ui/no-access'
import { CompanyWizard } from '@/components/register/company-wizard'
import { AddCompanyButton } from '@/components/organization/add-company-button'

/** Add a company (client) to the active organization: OWNER/ADMIN only. */
export default async function AddCompanyPage() {
  const ctx = await getPageContext()
  const org = await getActiveOrganization(ctx)
  if (!org || !org.canManage) return <NoAccess />

  const count = await prisma.companyConfig.count({ where: { organizationId: org.id } })
  if (!canAddCompany(org, count) && org.kind === 'EMPRESA') {
    // EMPRESA with its company already: confirm the move to Socio first.
    return (
      <div className="mx-auto mt-16 max-w-md text-center">
        <AddCompanyButton
          organizationId={org.id}
          organizationName={org.name}
          label="Agregar empresa"
          mode={org.role === 'OWNER' ? 'upgrade' : 'owner-only'}
          offerText={upgradeOfferText()}
          initiallyOpen
        />
      </div>
    )
  }
  if (!canAddCompany(org, count)) {
    return (
      <div className="mx-auto mt-16 max-w-md rounded-xl border border-[#e0f2fe] bg-white px-6 py-8 text-center">
        <i className="ti ti-building-plus text-2xl text-[#94a3b8]" aria-hidden />
        <p className="mt-3 text-sm font-medium text-[#0c1e3c]">
          {COMPANY_LIMIT_MESSAGE}
        </p>
        <Link href="/precios#contacto" className="mt-4 inline-block text-sm text-[#06b6d4] hover:underline">
          Escribinos
        </Link>
      </div>
    )
  }

  return (
    <CompanyWizard
      mode="organization"
      organizationId={org.id}
      title={org.kind === 'EMPRESA' ? 'Agregar empresa' : 'Agregar cliente'}
    />
  )
}
