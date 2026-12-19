import Link from 'next/link'
import { redirect } from 'next/navigation'
import { RegistrationStatus, LeadKind } from '@prisma/client'
import { cn } from '@/lib/cn'
import { getPageContext } from '@/lib/authz/request-context'
import { isPlatformAdmin } from '@/lib/authz/guards'
import { prisma } from '@/lib/db/prisma'
import { runUnscoped } from '@/lib/db/unscoped'
import { Card, CardBody } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Table, THead, TBody, Tr, Th, Td } from '@/components/ui/table'
import {
  CompanyStatusToggle,
  CompanyRunButton,
  ViewAsButton,
  UserRoleToggle,
  UserResetPasswordButton,
  RunAllButton,
} from '@/components/admin/admin-actions'
import { formatDateDMY, formatRelativeTime } from '@/lib/format'
import { montevideoStartOfTodayInstant } from '@/lib/dates'
import { planStatusLabel } from '@/lib/plans'
import { daysLeftLabel, montevideoDateInput } from '@/lib/subscriptions/display'
import { SubscriptionManager } from '@/components/admin/subscription-manager'
import { InvoiceIssuedForm } from '@/components/admin/invoice-issued-form'
import { isBillingEnabled } from '@/lib/billing/config'
import { billingByOrganization, pendingInvoices, type OrgBillingSummary } from '@/lib/billing/admin-queries'
import { BILLING_STATUS_LABELS, PAYMENT_STATUS_LABELS } from '@/lib/billing/display'
import { formatMoney, formatRate, shortDay } from '@/lib/billing/catalog'
import { missingInvoiceData } from '@/lib/billing/invoice'
import { fiscalIdsProblems } from '@/lib/rut-uy'
import { MANUAL_RUN_KIND } from '@/lib/opportunities/manual-add'

const REGISTRATION_META: Record<RegistrationStatus, { label: string; className: string }> = {
  PENDING: { label: 'Pendiente', className: 'bg-amber-100 text-amber-700' },
  ACTIVE: { label: 'Activa', className: 'bg-[#d1fae5] text-[#065f46]' },
  SUSPENDED: { label: 'Suspendida', className: 'bg-red-100 text-red-700' },
}

type SearchParams = { [key: string]: string | string[] | undefined }

/** PAG1: an organization's card subscription in the plans table. */
function MpStatusCell({ billing, activationSource }: { billing: OrgBillingSummary | null; activationSource: string | null }) {
  const source = activationSource === 'MERCADOPAGO' ? 'Activa por tarjeta' : activationSource === 'MANUAL' ? 'Activación manual' : null
  if (!billing) return <span>{source ?? '—'}</span>
  return (
    <div className="space-y-0.5">
      <div className="font-medium text-[#0c1e3c]">
        {BILLING_STATUS_LABELS[billing.status] ?? billing.status}
        {billing.cancelAtPeriodEnd && billing.status !== 'pending' ? ' · termina al fin del período' : ''}
      </div>
      <div>
        {billing.plan} {billing.period === 'ANNUAL' ? 'anual' : 'mensual'} · {formatMoney(billing.amount, billing.currency)}
      </div>
      <div>
        Último pago:{' '}
        {billing.lastPayment
          ? `${PAYMENT_STATUS_LABELS[billing.lastPayment.status] ?? billing.lastPayment.status} ${formatMoney(billing.lastPayment.amount, billing.lastPayment.currency)} · ${formatDateDMY(billing.lastPayment.at)}`
          : '—'}
      </div>
      <div>Próximo cobro: {billing.nextChargeAt ? formatDateDMY(billing.nextChargeAt) : '—'}</div>
      {source && <div>{source}</div>}
      {billing.providerSubscriptionId && (
        <div>
          {billing.link ? (
            <a href={billing.link} target="_blank" rel="noopener noreferrer" className="text-[#0e7490] hover:underline">
              Preapproval {billing.providerSubscriptionId}
            </a>
          ) : (
            <span>Preapproval {billing.providerSubscriptionId}</span>
          )}
        </div>
      )}
    </div>
  )
}

export default async function AdminPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await getPageContext()
  if (!isPlatformAdmin(ctx)) redirect('/tablero')

  const leadKindParam = Array.isArray(searchParams.leadKind)
    ? searchParams.leadKind[0]
    : searchParams.leadKind
  const leadKind =
    leadKindParam === 'NICHOS_NEWSLETTER' || leadKindParam === 'CONTACT'
      ? (leadKindParam as LeadKind)
      : undefined
  const leads = await prisma.landingLead.findMany({
    where: leadKind ? { kind: leadKind } : undefined,
    orderBy: { createdAt: 'desc' },
    take: 500,
  })

  // "Corridas hoy" counts by the Montevideo calendar day (startedAt is a real
  // instant), not the server's UTC day.
  const startOfTodayInstant = montevideoStartOfTodayInstant()

  // Platform-wide stats: deliberately across every company (staff only, above).
  const [companies, lastRunPerCompany, users, lastRun, totalOpportunities, runsToday] =
    await runUnscoped('platform admin dashboard: global stats', () => Promise.all([
      prisma.companyConfig.findMany({
        orderBy: { createdAt: 'desc' },
        include: {
          _count: { select: { users: true, opportunities: true } },
          profile: { select: { legalName: true, rut: true } },
        },
      }),
      prisma.run.groupBy({
        by: ['companyId'],
        _max: { startedAt: true },
      }),
      prisma.user.findMany({
        orderBy: { createdAt: 'desc' },
        include: { company: { select: { companyName: true } } },
      }),
      prisma.run.findFirst({ where: { kind: { not: MANUAL_RUN_KIND } }, orderBy: { startedAt: 'desc' } }),
      prisma.opportunity.count(),
      prisma.run.count({ where: { kind: { not: MANUAL_RUN_KIND }, startedAt: { gte: startOfTodayInstant } } }),
    ]))

  // Organizations with their subscription (plans and trials).
  const organizations = await prisma.organization.findMany({
    orderBy: { name: 'asc' },
    select: {
      id: true,
      name: true,
      kind: true,
      subscription: {
        select: { plan: true, status: true, trialEndsAt: true, courtesy: true, activationSource: true, currentPeriodEnd: true },
      },
      _count: { select: { companies: true } },
    },
  })
  const now = new Date()
  // PAG1: approved card charges whose e-factura is still to be issued.
  const billingEnabled = isBillingEnabled()
  const invoices = billingEnabled ? await pendingInvoices() : []
  const billingByOrg = billingEnabled ? await billingByOrganization() : new Map<string, OrgBillingSummary>()

  const lastRunMap = new Map(
    lastRunPerCompany.map((r) => [r.companyId, r._max.startedAt])
  )

  return (
    <div className="space-y-8">
      <header>
        <h1 className="text-[22px] font-semibold tracking-[-0.3px] text-[#0c1e3c]">Admin</h1>
        <p className="text-sm text-[#6b7280]">Gestión de empresas, usuarios y sistema.</p>
      </header>

      {/* PAG1 — Pending e-facturas (card charges) */}
      {billingEnabled && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-[#0c1e3c]">Facturas pendientes ({invoices.length})</h2>
          {invoices.length === 0 ? (
            <p className="text-sm text-[#64748b]">No hay cobros aprobados sin factura.</p>
          ) : (
            <Card>
              <Table>
                <THead>
                  <Tr>
                    <Th>Empresa</Th>
                    <Th>Razón social</Th>
                    <Th>RUT</Th>
                    <Th>USD (IVA incl.)</Th>
                    <Th>Cotización BCU</Th>
                    <Th>Cobrado</Th>
                    <Th>Fecha</Th>
                    <Th>Factura</Th>
                  </Tr>
                </THead>
                <TBody>
                  {invoices.map((inv) => {
                    const missing = missingInvoiceData(inv)
                    return (
                      <Tr key={inv.paymentId}>
                        <Td className="max-w-[180px] truncate font-medium" title={inv.companyName}>
                          {inv.companyName}
                        </Td>
                        <Td className={cn(missing.legalName && 'font-medium text-red-600')}>
                          {missing.legalName ? 'Falta razón social' : inv.legalName}
                        </Td>
                        <Td className={cn('whitespace-nowrap', missing.rut && 'font-medium text-red-600')}>
                          {missing.rut ? 'Falta RUT' : inv.rut}
                        </Td>
                        <Td className="whitespace-nowrap">{inv.amountUsd !== null ? formatMoney(inv.amountUsd, 'USD') : '—'}</Td>
                        <Td className="whitespace-nowrap">
                          {inv.fxRate !== null ? `${formatRate(inv.fxRate)}${inv.fxDate ? ` (${shortDay(inv.fxDate.toISOString())})` : ''}` : '—'}
                        </Td>
                        <Td className="whitespace-nowrap">{formatMoney(inv.amount, inv.currency)}</Td>
                        <Td className="whitespace-nowrap text-[#6b7280]">
                          {inv.paidAt ? formatDateDMY(inv.paidAt) : '—'}
                        </Td>
                        <Td>
                          <InvoiceIssuedForm paymentId={inv.paymentId} />
                        </Td>
                      </Tr>
                    )
                  })}
                </TBody>
              </Table>
            </Card>
          )}
        </section>
      )}

      {/* Section 0 — Plans and trials */}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-[#0c1e3c]">Planes y pruebas</h2>
        <Card>
          <Table>
            <THead>
              <Tr>
                <Th>Organización</Th>
                <Th>Plan</Th>
                <Th>Fin de prueba</Th>
                <Th>Cortesía</Th>
                <Th>Empresas</Th>
                {billingEnabled && <Th>Mercado Pago</Th>}
                <Th>Acciones</Th>
              </Tr>
            </THead>
            <TBody>
              {organizations.map((org) => {
                const sub = org.subscription
                return (
                  <Tr key={org.id}>
                    <Td className="max-w-[200px] truncate font-medium text-[#0c1e3c]" title={org.name}>
                      {org.name}
                    </Td>
                    <Td className="whitespace-nowrap">
                      {sub ? planStatusLabel(sub, now) : 'Sin suscripción'}
                    </Td>
                    <Td className="whitespace-nowrap text-[#6b7280]">
                      {sub?.status === 'TRIALING' && sub.trialEndsAt
                        ? `${formatDateDMY(sub.trialEndsAt)} · ${daysLeftLabel(sub.trialEndsAt, now)}`
                        : '—'}
                    </Td>
                    <Td>{sub?.courtesy ? 'Sí' : '—'}</Td>
                    <Td>{org._count.companies}</Td>
                    {billingEnabled && (
                      <Td className="min-w-[220px] text-xs text-[#475569]">
                        <MpStatusCell billing={billingByOrg.get(org.id) ?? null} activationSource={sub?.activationSource ?? null} />
                      </Td>
                    )}
                    <Td className="whitespace-nowrap">
                      <SubscriptionManager
                        organizationId={org.id}
                        organizationName={org.name}
                        plan={sub?.plan ?? (org.kind === 'EMPRESA' ? 'EMPRESA' : org.kind === 'SOCIO' ? 'SOCIO' : 'SOCIO_RED')}
                        status={sub?.status ?? 'TRIALING'}
                        trialEndDate={sub?.trialEndsAt ? montevideoDateInput(sub.trialEndsAt) : null}
                        courtesy={sub?.courtesy ?? false}
                      />
                    </Td>
                  </Tr>
                )
              })}
            </TBody>
          </Table>
        </Card>
      </section>

      {/* Section 1 — Companies */}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-[#0c1e3c]">Empresas registradas</h2>
        <Card>
          <Table>
            <THead>
              <Tr>
                <Th>Empresa</Th>
                <Th>Estado</Th>
                <Th>Usuarios</Th>
                <Th>Oportunidades</Th>
                <Th>Datos fiscales</Th>
                <Th>Última ejecución</Th>
                <Th>Registrada</Th>
                <Th>Acciones</Th>
              </Tr>
            </THead>
            <TBody>
              {companies.map((company) => {
                const lastRunAt = lastRunMap.get(company.id) ?? null
                const meta = REGISTRATION_META[company.registrationStatus]
                const fiscalProblems = fiscalIdsProblems(company.profile?.legalName ?? null, company.profile?.rut ?? null)
                return (
                  <Tr key={company.id}>
                    <Td
                      className="max-w-[160px] truncate font-medium text-[#0c1e3c]"
                      title={company.companyName}
                    >
                      {company.companyName}
                    </Td>
                    <Td>
                      <Badge className={meta.className}>{meta.label}</Badge>
                    </Td>
                    <Td>{company._count.users}</Td>
                    <Td>{company._count.opportunities}</Td>
                    <Td className="whitespace-nowrap">
                      {fiscalProblems.length > 0 ? (
                        <span
                          className="font-medium text-red-600"
                          title={fiscalProblems.map((p) => (p.detail ? `${p.problem}: ${p.detail}` : p.problem)).join(' · ')}
                        >
                          Faltan datos fiscales
                        </span>
                      ) : (
                        <span className="text-[#6b7280]">OK</span>
                      )}
                    </Td>
                    <Td className="whitespace-nowrap text-[#6b7280]">
                      {lastRunAt ? formatRelativeTime(lastRunAt) : '—'}
                    </Td>
                    <Td className="whitespace-nowrap text-[#6b7280]">
                      {formatDateDMY(company.registeredAt ?? company.createdAt)}
                    </Td>
                    <Td className="whitespace-nowrap">
                      <div className="flex flex-nowrap items-center gap-1.5">
                        <CompanyStatusToggle
                          companyId={company.id}
                          status={company.registrationStatus}
                        />
                        <ViewAsButton companyId={company.id} />
                        <CompanyRunButton companyId={company.id} />
                      </div>
                    </Td>
                  </Tr>
                )
              })}
            </TBody>
          </Table>
        </Card>
      </section>

      {/* Section 2 — Users */}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-[#0c1e3c]">Usuarios</h2>
        <Card>
          <Table>
            <THead>
              <Tr>
                <Th>Nombre</Th>
                <Th>Email</Th>
                <Th>Empresa</Th>
                <Th>Rol</Th>
                <Th>Creado</Th>
                <Th>Acciones</Th>
              </Tr>
            </THead>
            <TBody>
              {users.map((user) => (
                <Tr key={user.id}>
                  <Td className="font-medium text-[#0c1e3c]">{user.name ?? '—'}</Td>
                  <Td className="text-[#6b7280]">{user.email}</Td>
                  <Td className="text-[#6b7280]">{user.company.companyName}</Td>
                  <Td>
                    <Badge
                      className={
                        user.role === 'ADMIN'
                          ? 'bg-indigo-100 text-indigo-700'
                          : 'bg-gray-100 text-gray-600'
                      }
                    >
                      {user.role}
                    </Badge>
                  </Td>
                  <Td className="whitespace-nowrap text-[#6b7280]">
                    {formatDateDMY(user.createdAt)}
                  </Td>
                  <Td className="whitespace-nowrap">
                    <div className="flex flex-nowrap items-center gap-1.5">
                      <UserRoleToggle userId={user.id} role={user.role} />
                      <UserResetPasswordButton userId={user.id} />
                    </div>
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </Card>
      </section>

      {/* Section 3 — System status */}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-[#0c1e3c]">Estado del sistema</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Card>
            <CardBody>
              <div className="text-sm text-[#6b7280]">Última ejecución (global)</div>
              <div className="mt-1 text-lg font-semibold text-[#0c1e3c]">
                {lastRun ? formatRelativeTime(lastRun.startedAt) : '—'}
              </div>
            </CardBody>
          </Card>
          <Card>
            <CardBody>
              <div className="text-sm text-[#6b7280]">Oportunidades en la base</div>
              <div className="mt-1 text-lg font-semibold text-[#0c1e3c]">
                {totalOpportunities}
              </div>
            </CardBody>
          </Card>
          <Card>
            <CardBody>
              <div className="text-sm text-[#6b7280]">Ejecuciones hoy</div>
              <div className="mt-1 text-lg font-semibold text-[#0c1e3c]">{runsToday}</div>
            </CardBody>
          </Card>
        </div>
        <RunAllButton />
      </section>

      {/* Section — Landing leads */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold text-[#0c1e3c]">Leads</h2>
          <div className="flex items-center gap-2 text-xs">
            <Link
              href="/admin"
              className={cn(
                'rounded-full px-3 py-1 font-medium',
                !leadKind ? 'bg-[#0c1e3c] text-white' : 'bg-[#f1f5f9] text-[#6b7280] hover:bg-[#e0f2fe]'
              )}
            >
              Todos
            </Link>
            <Link
              href="/admin?leadKind=NICHOS_NEWSLETTER"
              className={cn(
                'rounded-full px-3 py-1 font-medium',
                leadKind === 'NICHOS_NEWSLETTER'
                  ? 'bg-[#0c1e3c] text-white'
                  : 'bg-[#f1f5f9] text-[#6b7280] hover:bg-[#e0f2fe]'
              )}
            >
              Boletín
            </Link>
            <Link
              href="/admin?leadKind=CONTACT"
              className={cn(
                'rounded-full px-3 py-1 font-medium',
                leadKind === 'CONTACT'
                  ? 'bg-[#0c1e3c] text-white'
                  : 'bg-[#f1f5f9] text-[#6b7280] hover:bg-[#e0f2fe]'
              )}
            >
              Contacto
            </Link>
            <a
              href={`/api/admin/leads${leadKind ? `?kind=${leadKind}` : ''}`}
              className="rounded-full bg-[#06b6d4] px-3 py-1 font-medium text-white hover:bg-[#0891b2]"
            >
              Descargar CSV
            </a>
          </div>
        </div>
        <Card>
          {leads.length === 0 ? (
            <p className="px-5 py-8 text-center text-sm text-[#6b7280]">Todavía no hay leads.</p>
          ) : (
            <Table>
              <THead>
                <Tr>
                  <Th>Fecha</Th>
                  <Th>Tipo</Th>
                  <Th>Email</Th>
                  <Th>Nombre / Organización</Th>
                  <Th>Rubro / Plan</Th>
                  <Th>Mensaje</Th>
                </Tr>
              </THead>
              <TBody>
                {leads.map((lead) => (
                  <Tr key={lead.id}>
                    <Td className="whitespace-nowrap text-xs text-[#6b7280]">
                      {formatDateDMY(lead.createdAt)}
                    </Td>
                    <Td className="whitespace-nowrap text-xs">
                      {lead.kind === 'NICHOS_NEWSLETTER' ? 'Boletín' : 'Contacto'}
                    </Td>
                    <Td className="text-xs text-[#0c1e3c]">{lead.email}</Td>
                    <Td className="text-xs text-[#6b7280]">
                      {[lead.name, lead.organization].filter(Boolean).join(' · ') || '—'}
                    </Td>
                    <Td className="text-xs text-[#6b7280]">
                      {[lead.rubro, lead.interestPlan].filter(Boolean).join(' · ') || '—'}
                    </Td>
                    <Td className="max-w-[320px] truncate text-xs text-[#6b7280]" title={lead.message ?? undefined}>
                      {lead.message || '—'}
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
      </section>
    </div>
  )
}
