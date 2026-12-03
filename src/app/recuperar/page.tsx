'use client'

import { useState, type FormEvent } from 'react'
import Link from 'next/link'
import { LogoMark } from '@/components/ui/logo'
import { requestPasswordReset } from '@/lib/actions/password-reset'

export default function RecuperarPage() {
  const [email, setEmail] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setLoading(true)
    // The action always answers with the same generic message (no enumeration).
    const result = await requestPasswordReset(email)
    setMessage(result.message)
    setLoading(false)
  }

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
          <p className="mt-2 text-sm text-[#64748b]">Recuperar acceso</p>
        </div>

        {message ? (
          <div className="space-y-4">
            <p className="rounded-lg bg-[#ecfeff] px-3 py-3 text-sm text-[#0c1e3c]">{message}</p>
            <Link
              href="/login"
              className="block w-full rounded-lg bg-[#06b6d4] py-2.5 text-center text-sm font-medium text-white transition-colors hover:bg-[#0891b2]"
            >
              Volver a iniciar sesión
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <p className="text-sm text-[#334155]">
              Ingresá tu email y, si existe una cuenta, te enviamos un enlace para elegir una nueva
              contraseña.
            </p>
            <div>
              <label htmlFor="email" className="mb-1 block text-sm font-medium text-[#0c1e3c]">
                Email
              </label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-lg border border-[#e0f2fe] px-3 py-2 text-sm text-[#0c1e3c] outline-none focus:border-[#06b6d4] focus:ring-1 focus:ring-[#06b6d4]"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg bg-[#06b6d4] py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#0891b2] active:scale-[0.98] disabled:opacity-60"
            >
              {loading ? 'Enviando…' : 'Enviar enlace'}
            </button>
            <Link
              href="/login"
              className="block text-center text-sm text-[#64748b] hover:text-[#06b6d4]"
            >
              Volver a iniciar sesión
            </Link>
          </form>
        )}
      </div>
    </div>
  )
}
