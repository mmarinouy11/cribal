import Link from 'next/link'
import { prisma } from '@/lib/db/prisma'
import { getActiveOrganization, getPageContext } from '@/lib/authz/request-context'
import { addCompanyDecision, planStateFor, upgradeOfferText } from '@/lib/plans'
import { billingConfig } from '@/lib/billing/config'
import { socioAmountChange } from '@/lib/billing/service'
import { formatMoney } from '@/lib/billing/catalog'
import { amountPerPeriod } from '@/lib/billing/display'
import { NoAccess } from '@/components/ui/no-access'
import { CompanyWizard } from '@/components/register/company-wizard'
import { AddCompanyButton } from '@/components/organization/add-company-button'

/** Add a company (client) to the active organization: OWNER/ADMIN only. */
export default async function AddCompanyPage() {
  const ctx = await getPageContext()
  const org = await getActiveOrganization(ctx)
  if (!org || !org.canManage) return <NoAccess />

  const count = await prisma.companyConfig.count({ where: { organizationId: org.id } })
  const decision = addCompanyDecision(planStateFor(org.subscription, org.kind), count, new Date())
  // PAG1: with a Socio card subscription, the new amount before confirming.
  const config = billingConfig()
  const amountChange = config.enabled && decision.allowed ? await socioAmountChange(org.id, count + 1, config) : null
  const amountNotice =
    amountChange && amountChange.to.gross !== amountChange.from
      ? `Con este cliente tu suscripción pasa de ${formatMoney(amountChange.from, amountChange.to.currency)} a ${amountPerPeriod(amountChange.to.gross, amountChange.to.currency, amountChange.to.period)} (IVA incluido), desde el próximo cobro.`
      : null
  if (!decision.allowed && decision.reason === 'UPGRADE') {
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
  if (!decision.allowed) {
    return (
      <div className="mx-auto mt-16 max-w-md rounded-xl border border-[#e0f2fe] bg-white px-6 py-8 text-center">
        <i className="ti ti-building-plus text-2xl text-[#94a3b8]" aria-hidden />
        <p className="mt-3 text-sm font-medium text-[#0c1e3c]">
          {decision.message}
        </p>
        <Link href="/precios#contacto" className="mt-4 inline-block text-sm text-[#06b6d4] hover:underline">
          Escribinos
        </Link>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {(amountNotice ?? decision.notice) && (
        <p className="mx-auto max-w-lg rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-[#92400e]">
          {amountNotice ?? decision.notice}
        </p>
      )}
    <CompanyWizard
      mode="organization"
      organizationId={org.id}
      title={org.kind === 'EMPRESA' ? 'Agregar empresa' : 'Agregar cliente'}
    />
    </div>
  )
}
