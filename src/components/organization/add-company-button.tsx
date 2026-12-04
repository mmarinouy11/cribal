'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { upgradeToSocio } from '@/lib/actions/organization'
import { buttonClass } from '@/components/ui/button-styles'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { REGISTER_COPY } from '@/content/landing/copy'

interface AddCompanyButtonProps {
  organizationId: string
  organizationName: string
  label: string
  /**
   * 'add': go to the wizard. 'upgrade': EMPRESA owner — confirm the move to
   * Socio first. 'owner-only': EMPRESA admin (only the owner can upgrade).
   */
  mode: 'add' | 'upgrade' | 'owner-only'
  /** upgradeOfferText() from lib/plans (built on the server). */
  offerText: string
  /** Open the upgrade dialog right away (/organizacion/agregar). */
  initiallyOpen?: boolean
}

/** "Agregar cliente / empresa", with the EMPRESA → SOCIO confirmation. */
export function AddCompanyButton({
  organizationId,
  organizationName,
  label,
  mode,
  offerText,
  initiallyOpen = false,
}: AddCompanyButtonProps) {
  const router = useRouter()
  const [open, setOpen] = useState(initiallyOpen)
  const [studioName, setStudioName] = useState(organizationName)
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  if (mode === 'add') {
    return (
      <Link href="/organizacion/agregar" className={buttonClass('primary', 'sm')}>
        <i className="ti ti-plus" aria-hidden />
        {label}
      </Link>
    )
  }
  if (mode === 'owner-only') {
    return (
      <p className="text-sm text-[#64748b]">
        {offerText} Solo el dueño de la organización puede hacer el cambio.
      </p>
    )
  }

  function confirm() {
    setError(null)
    startTransition(async () => {
      try {
        const result = await upgradeToSocio(organizationId, studioName)
        if (!result.ok) {
          setError(result.message)
          return
        }
        setOpen(false)
        router.push('/organizacion/agregar')
        router.refresh()
      } catch {
        setError('No se pudo cambiar de plan. Intentá nuevamente.')
      }
    })
  }

  return (
    <>
      {!initiallyOpen && (
        <button type="button" onClick={() => setOpen(true)} className={buttonClass('primary', 'sm')}>
          <i className="ti ti-plus" aria-hidden />
          {label}
        </button>
      )}
      <ConfirmDialog
        open={open}
        title="Pasá al plan Socio"
        confirmLabel="Pasar a Socio y continuar"
        isPending={isPending}
        onConfirm={confirm}
        onCancel={() => (initiallyOpen ? router.push('/organizacion') : setOpen(false))}
      >
        <p>{offerText}</p>
        <label htmlFor="upgrade-studio-name" className="mt-4 block text-sm font-medium text-[#0c1e3c]">
          {REGISTER_COPY.studioNameLabel}
        </label>
        <input
          id="upgrade-studio-name"
          value={studioName}
          maxLength={120}
          onChange={(e) => setStudioName(e.target.value)}
          className="mt-1 w-full rounded-lg border border-[#e0f2fe] px-3 py-2 text-sm text-[#0c1e3c] focus:border-[#06b6d4] focus:outline-none"
        />
        {error && <p className="mt-2 text-sm text-[#dc2626]">{error}</p>}
      </ConfirmDialog>
    </>
  )
}
