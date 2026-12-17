import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db/prisma'
import {
  getActiveCompany,
  getActiveOrganization,
  getDashboardScope,
  getPageContext,
  listAccessibleCompanies,
} from '@/lib/authz/request-context'
import { canManageActive } from '@/lib/authz/context-core'
import { isPlatformAdmin } from '@/lib/authz/guards'
import { Sidebar } from '@/components/sidebar'
import { PageContainer } from '@/components/ui/page-container'
import { CanManageProvider } from '@/components/company/read-only-context'
import { AdminViewBanner } from '@/components/company/admin-view-banner'
import type { CompanyChoice } from '@/components/company/company-switcher'
import { ALL_COMPANIES_ID, ALL_COMPANIES_LABEL } from '@/lib/company/all-companies'
import { cn } from '@/lib/cn'
import { subscriptionBanner } from '@/lib/subscriptions/display'
import { isBillingEnabled } from '@/lib/billing/config'
import { hasOpenBillingSubscription } from '@/lib/billing/queries'
import { SubscriptionBanner } from '@/components/subscription/subscription-banner'

/** Every company, for the platform-admin "ver como" list (names only). */
async function allCompaniesForAdmin(): Promise<CompanyChoice[]> {
  const rows = await prisma.companyConfig.findMany({
    select: { id: true, companyName: true },
    orderBy: [{ companyName: 'asc' }, { id: 'asc' }],
  })
  return rows.map((r) => ({ id: r.id, name: r.companyName }))
}

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const session = await auth()
  if (!session) redirect('/login')
  // Validates the user still exists (else → /login) and gives the DB role.
  const ctx = await getPageContext()
  const admin = isPlatformAdmin(ctx)
  // Verified against the database on every request (never the raw cookies).
  const [active, accessible, allCompanies, organization] = await Promise.all([
    getActiveCompany(ctx),
    listAccessibleCompanies(ctx),
    admin ? allCompaniesForAdmin() : Promise.resolve([]),
    getActiveOrganization(ctx),
  ])
  const dashboard = await getDashboardScope(ctx)
  const adminView = active?.mode === 'ADMIN_VIEW'
  // Trial / plan banner for members of the active company's organization.
  const banner = organization ? subscriptionBanner(organization.subscription, new Date()) : null
  // PAG1: with card billing on, managers subscribe from /plan; an organization
  // that already subscribed (or is checking out) is not nagged about its trial.
  const billing = isBillingEnabled() && organization?.canManage && banner ? await hasOpenBillingSubscription(organization.id) : null
  const showBanner = banner && !(billing && banner.kind === 'ending')
  const subscribeHref = billing === false ? '/plan' : null

  return (
    <div className="min-h-screen bg-[#f0f9ff]">
      <Sidebar
        activeCompany={
          active
            ? { id: active.companyId, name: active.companyName }
            : dashboard?.scope.kind === 'all'
              ? { id: ALL_COMPANIES_ID, name: ALL_COMPANIES_LABEL }
              : null
        }
        companies={accessible.map((c) => ({ id: c.id, name: c.name }))}
        allCompanies={allCompanies}
        adminView={adminView}
        userName={session.user.name ?? session.user.email ?? 'Usuario'}
        userEmail={session.user.email ?? ''}
        isAdmin={admin}
        organization={
          organization
            ? { name: organization.name, kind: organization.kind, canManage: organization.canManage }
            : null
        }
        billingEnabled={isBillingEnabled()}
      />
      {active && adminView && <AdminViewBanner companyName={active.companyName} />}
      <main className={cn('ml-60 min-h-screen p-8', adminView && 'pt-[72px]')}>
        <CanManageProvider value={canManageActive(active)}>
          <PageContainer>
            {banner && showBanner && <SubscriptionBanner banner={banner} subscribeHref={subscribeHref} />}
            {children}
          </PageContainer>
        </CanManageProvider>
      </main>
    </div>
  )
}
