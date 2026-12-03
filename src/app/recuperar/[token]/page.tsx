import Link from 'next/link'
import { LogoMark } from '@/components/ui/logo'
import { isResetTokenValid } from '@/lib/actions/password-reset'
import { ResetForm } from './reset-form'

// Server component: validate the token up front so an expired/used link shows a
// clear notice instead of a form that will only fail on submit.
export default async function ResetTokenPage({
  params,
}: {
  params: { token: string }
}) {
  const valid = await isResetTokenValid(params.token)

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#0c1e3c] px-4">
      <div className="w-full max-w-md rounded-xl bg-white p-8 shadow-2xl">
        <div className="mb-8 text-center">
          <div className="flex items-center justify-center gap-2.5">
            <LogoMark size={32} />
            <span
              className="text-2xl font-semibold text-[#0c1e3c]"
              style={{ letterSpacing: '-0.5px' }}
            >
              cribal
            </span>
          </div>
          <p className="mt-2 text-sm text-[#64748b]">Elegí una nueva contraseña</p>
        </div>

        {valid ? (
          <ResetForm token={params.token} />
        ) : (
          <div className="space-y-4">
            <p className="rounded-lg bg-red-50 px-3 py-3 text-sm text-[#dc2626]">
              El enlace no es válido o expiró. Los enlaces vencen en 1 hora y se pueden usar una sola
              vez.
            </p>
            <Link
              href="/recuperar"
              className="block w-full rounded-lg bg-[#06b6d4] py-2.5 text-center text-sm font-medium text-white transition-colors hover:bg-[#0891b2]"
            >
              Pedir un enlace nuevo
            </Link>
          </div>
        )}
      </div>
    </div>
  )
}
