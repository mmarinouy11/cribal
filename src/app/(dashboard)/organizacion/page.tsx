import Link from 'next/link'
import type { RegistrationStatus } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { getActiveCompany, getActiveOrganization, getPageContext } from '@/lib/authz/request-context'
import { activeOpportunityWhere } from '@/lib/opportunities/active'
import { addCompanyDecision, planStateFor, planStatusLabel, trialTerms, upgradeOfferText } from '@/lib/plans'
import { getAccessLevel } from '@/lib/subscriptions/rules'
import { daysLeftLabel, formatTrialDate } from '@/lib/subscriptions/display'
import { formatRelativeTime } from '@/lib/format'
import { NoAccess } from '@/components/ui/no-access'
import { isBillingEnabled } from '@/lib/billing/config'
import { plansHref } from '@/lib/billing/plan-access'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Table, THead, TBody, Tr, Th, Td } from '@/components/ui/table'
import { OrgNameForm } from '@/components/organization/org-name-form'
import { SwitchCompanyButton } from '@/components/organization/switch-company-button'
import { AddCompanyButton } from '@/components/organization/add-company-button'

const STATUS_META: Record<RegistrationStatus, { label: string; className: string }> = {
  PENDING: { label: 'Pendiente', className: 'bg-amber-100 text-amber-700' },
  ACTIVE: { label: 'Activa', className: 'bg-[#d1fae5] text-[#065f46]' },
  SUSPENDED: { label: 'Suspendida', className: 'bg-gray-100 text-gray-600' },
}

// Read-only plan: the daily review is paused, whatever the registration status.
const PAUSED = {
  label: 'En pausa',
  className: 'bg-amber-50 text-amber-700',
  title: 'La revisión diaria está pausada hasta que actives tu plan.',
}

const ROLE_LABELS = { OWNER: 'Dueño', ADMIN: 'Administrador', MEMBER: 'Miembro' } as const

/** "Mi organización": the active company's organization, for its OWNER/ADMIN. */
export default async function OrganizationPage() {
  const ctx = await getPageContext()
  const org = await getActiveOrganization(ctx)
  if (!org || !org.canManage) return <NoAccess />
  const active = await getActiveCompany(ctx)

  const companies = await prisma.companyConfig.findMany({
    where: { organizationId: org.id },
    orderBy: [{ companyName: 'asc' }, { id: 'asc' }],
    select: { id: true, companyName: true, registrationStatus: true, lastSuccessfulRunAt: true },
  })
  const companyIds = companies.map((c) => c.id)
  const [activeCounts, members] = await Promise.all([
    companyIds.length > 0
      ? prisma.opportunity.groupBy({
          by: ['companyId'],
          where: {
            companyId: { in: companyIds },
            source: { not: 'onboarding' },
            ...activeOpportunityWhere(new Date()),
          },
          _count: { _all: true },
        })
      : Promise.resolve([]),
    prisma.membership.findMany({
      where: { organizationId: org.id },
      orderBy: { createdAt: 'asc' },
      select: { role: true, scope: true, user: { select: { id: true, name: true, email: true } } },
    }),
  ])
  const activeByCompany = new Map(activeCounts.map((g) => [g.companyId, g._count._all]))
  const now = new Date()
  const plan = planStateFor(org.subscription, org.kind)
  const decision = addCompanyDecision(plan, companies.length, now)
  const canAdd = decision.allowed
  // The read-only state is told once, by the dashboard banner (layout).
  const readOnly = getAccessLevel(plan, now) === 'READ_ONLY'
  const terms = trialTerms(Boolean(org.subscription?.courtesy))
  const trialEndsAt = plan.status === 'TRIALING' && !readOnly ? plan.trialEndsAt : null
  const addLabel = org.kind === 'EMPRESA' ? 'Agregar empresa' : 'Agregar cliente'

  return (
    <div className="space-y-8">
      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-[22px] font-semibold tracking-[-0.3px] text-[#0c1e3c]">Mi organización</h1>
          <Badge className="bg-[#e0f2fe] text-[#0e7490]">
            {planStatusLabel({ ...plan, courtesy: org.subscription?.courtesy }, now)}
          </Badge>
        </div>
        {trialEndsAt && (
          <p className="text-sm text-[#475569]">
            {terms.Period} termina el{' '}
            {formatTrialDate(trialEndsAt)} ({daysLeftLabel(trialEndsAt, now)}).{' '}
            <Link href={plansHref(isBillingEnabled(), org.canManage)} className="font-medium text-[#0e7490] hover:underline">
              Ver planes
            </Link>
          </p>
        )}
        <OrgNameForm organizationId={org.id} initialName={org.name} disabled={readOnly || !org.canManage} />
      </header>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold text-[#0c1e3c]">
            {org.kind === 'EMPRESA' ? 'Empresa' : 'Clientes'} ({companies.length})
          </h2>
          {canAdd || (!decision.allowed && decision.reason === 'UPGRADE') ? (
            <AddCompanyButton
              organizationId={org.id}
              organizationName={org.name}
              label={addLabel}
              mode={canAdd ? 'add' : org.role === 'OWNER' ? 'upgrade' : 'owner-only'}
              offerText={upgradeOfferText()}
            />
          ) : decision.reason === 'READ_ONLY' ? null : (
            <p className="text-sm text-[#64748b]">
              {decision.message}{' '}
              <Link href="/precios#contacto" className="font-medium text-[#0e7490] hover:underline">
                Escribinos
              </Link>
            </p>
          )}
        </div>
        <Card>
          <Table>
            <THead>
              <Tr>
                <Th>Empresa</Th>
                <Th>Estado</Th>
                <Th>Última revisión</Th>
                <Th>Oportunidades activas</Th>
                <Th>{''}</Th>
              </Tr>
            </THead>
            <TBody>
              {companies.map((c) => (
                <Tr key={c.id}>
                  <Td className="max-w-[240px] truncate font-medium" title={c.companyName}>
                    {c.companyName}
                  </Td>
                  <Td>
                    {readOnly && c.registrationStatus === 'ACTIVE' ? (
                      <span title={PAUSED.title}>
                        <Badge className={PAUSED.className}>{PAUSED.label}</Badge>
                      </span>
                    ) : (
                      <Badge className={STATUS_META[c.registrationStatus].className}>
                        {STATUS_META[c.registrationStatus].label}
                      </Badge>
                    )}
                  </Td>
                  <Td className="whitespace-nowrap text-[#6b7280]">
                    {c.lastSuccessfulRunAt ? formatRelativeTime(c.lastSuccessfulRunAt) : 'Todavía no'}
                  </Td>
                  <Td>{activeByCompany.get(c.id) ?? 0}</Td>
                  <Td className="whitespace-nowrap text-right">
                    <SwitchCompanyButton companyId={c.id} active={active?.companyId === c.id} />
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </Card>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-[#0c1e3c]">Miembros ({members.length})</h2>
        <Card>
          <Table>
            <THead>
              <Tr>
                <Th>Nombre</Th>
                <Th>Email</Th>
                <Th>Rol</Th>
              </Tr>
            </THead>
            <TBody>
              {members.map((m) => (
                <Tr key={m.user.id}>
                  <Td className="font-medium">{m.user.name ?? '—'}</Td>
                  <Td className="text-[#6b7280]">{m.user.email}</Td>
                  <Td>
                    {ROLE_LABELS[m.role]}
                    {m.role === 'MEMBER' && m.scope === 'ASSIGNED' ? ' · empresas asignadas' : ''}
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </Card>
        <p className="text-xs text-[#94a3b8]">Pronto vas a poder invitar a tu equipo desde acá.</p>
      </section>
    </div>
  )
}
