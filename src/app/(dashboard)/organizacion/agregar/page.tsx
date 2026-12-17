import Link from 'next/link'
import { prisma } from '@/lib/db/prisma'
import { getActiveOrganization, getPageContext } from '@/lib/authz/request-context'
import { addCompanyDecision, planStateFor, upgradeOfferText } from '@/lib/plans'
import { billingConfig } from '@/lib/billing/config'
import { defaultBillingDeps, socioAmountChange } from '@/lib/billing/service'
import { formatMoney, formatUsdPrice } from '@/lib/billing/catalog'
import { perPeriod } from '@/lib/billing/display'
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
  const amountChange =
    config.enabled && decision.allowed
      ? await socioAmountChange({ config, currentRate: defaultBillingDeps().currentRate }, org.id, count + 1)
      : null
  const amountNotice = amountChange ? socioNotice(amountChange.to.gross, amountChange.to.period, amountChange.from, amountChange.charge) : null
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

/** PAG1.2: the new Socio price in USD and, with today's rate, in pesos. */
function socioNotice(
  grossUsd: number,
  period: Parameters<typeof perPeriod>[0],
  from: number,
  charge: { amount: number; currency: string } | null
): string | null {
  if (charge && charge.amount === from) return null
  const pesos = charge && charge.currency !== 'USD' ? ` (hoy ${formatMoney(charge.amount, charge.currency)} con la cotización BCU; se recalcula antes de cada cobro)` : ''
  return `Con este cliente tu suscripción pasa a ${formatUsdPrice(grossUsd)} ${perPeriod(period)} IVA incluido${pesos}, desde el próximo cobro.`
}
