import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import {
  getActiveCompany,
  getPageContext,
  listAccessibleCompanies,
} from '@/lib/authz/request-context'
import { isPlatformAdmin } from '@/lib/authz/guards'
import { Sidebar } from '@/components/sidebar'
import { PageContainer } from '@/components/ui/page-container'

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const session = await auth()
  if (!session) redirect('/login')
  // Validates the user still exists (else → /login) and gives the DB role.
  const ctx = await getPageContext()
  // Both verified against the database on every request (never the raw cookie).
  const [active, accessible] = await Promise.all([getActiveCompany(ctx), listAccessibleCompanies(ctx)])

  return (
    <div className="min-h-screen bg-[#f0f9ff]">
      <Sidebar
        activeCompany={active ? { id: active.companyId, name: active.companyName } : null}
        companies={accessible.map((c) => ({ id: c.id, name: c.name }))}
        userName={session.user.name ?? session.user.email ?? 'Usuario'}
        userEmail={session.user.email ?? ''}
        isAdmin={isPlatformAdmin(ctx)}
      />
      <main className="ml-60 min-h-screen p-8">
        <PageContainer>{children}</PageContainer>
      </main>
    </div>
  )
}
