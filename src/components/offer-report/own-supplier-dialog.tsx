'use client'

import { useEffect, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { chooseOwnSupplier } from '@/lib/actions/offer-reports'

// MKT3b: "¿Cuál es tu empresa en este reporte?" — shown when the profile's razón
// social matches no offerer (or more than one), and whenever the user wants to
// change it. Saves offer_reports.ownSupplierName.

const NONE = ''

export function OwnSupplierDialog({
  open,
  opportunityId,
  suppliers,
  current,
  candidates,
  reason,
  onClose,
  onError,
}: {
  open: boolean
  opportunityId: string
  /** Every offerer of the report, as SICE writes it. */
  suppliers: readonly string[]
  current: string | null
  /** The offerers the razón social matched (several): listed first. */
  candidates?: readonly string[]
  /** Why it opens: no match after an upload, several matches, or the user changing it. */
  reason: 'none' | 'ambiguous' | 'change'
  onClose: () => void
  onError: (message: string) => void
}) {
  const router = useRouter()
  const [choice, setChoice] = useState<string>(current ?? NONE)
  const [pending, startTransition] = useTransition()
  useEffect(() => {
    if (open) setChoice(current ?? NONE)
  }, [open, current])

  const first = candidates ?? []
  const ordered = [...first, ...suppliers.filter((s) => !first.includes(s)).sort((a, b) => a.localeCompare(b, 'es'))]

  function save() {
    startTransition(async () => {
      const result = await chooseOwnSupplier(opportunityId, choice === NONE ? null : choice)
      if (!result.ok) {
        onError(result.message)
        return
      }
      onClose()
      router.refresh()
    })
  }

  return (
    <ConfirmDialog
      open={open}
      title="¿Cuál es tu empresa en este reporte?"
      confirmLabel="Guardar"
      isPending={pending}
      onConfirm={save}
      onCancel={onClose}
    >
      <p className="mb-3 text-[#475569]">
        {reason === 'ambiguous'
          ? 'Tu razón social coincide con más de un oferente. Elegí el que es tu empresa.'
          : reason === 'none'
            ? 'No encontramos tu razón social entre los oferentes. Elegí cuál es tu empresa.'
            : 'Elegí cuál de los oferentes es tu empresa.'}{' '}
        Podés cambiarlo después.
      </p>
      <fieldset className="max-h-72 space-y-1 overflow-y-auto">
        <legend className="sr-only">Oferentes del reporte</legend>
        {ordered.map((name) => (
          <label key={name} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 hover:bg-[#f0f9ff]">
            <input type="radio" name="own-supplier" value={name} checked={choice === name} onChange={() => setChoice(name)} />
            <span className="text-[#0c1e3c]">{name}</span>
          </label>
        ))}
        <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-[#64748b] hover:bg-[#f0f9ff]">
          <input type="radio" name="own-supplier" value={NONE} checked={choice === NONE} onChange={() => setChoice(NONE)} />
          <span>Mi empresa no está en este reporte</span>
        </label>
      </fieldset>
    </ConfirmDialog>
  )
}
