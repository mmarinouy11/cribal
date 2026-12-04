import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { getPageContext } from '@/lib/authz/request-context'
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

  return (
    <div className="min-h-screen bg-[#f0f9ff]">
      <Sidebar
        companyName={session.user.companyName}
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
