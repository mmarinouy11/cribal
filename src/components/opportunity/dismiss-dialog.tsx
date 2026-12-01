'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'

const DISMISS_REASONS = [
  'No es nuestro rubro',
  'Requisitos técnicos que no cumplimos',
  'Precio estimado fuera de mercado',
  'Plazo de ejecución inviable',
  'Ya tiene un proveedor establecido',
  'Otro motivo',
]

/** Shared "Desestimar" dialog: pick a reason + optional comment, then confirm. */
export function DismissDialog({
  open,
  isPending,
  onClose,
  onConfirm,
}: {
  open: boolean
  isPending: boolean
  onClose: () => void
  onConfirm: (reason: string, comment: string) => void
}) {
  const [reason, setReason] = useState('')
  const [comment, setComment] = useState('')

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      onClick={() => !isPending && onClose()}
    >
      <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-lg font-semibold text-[#0c1e3c]">Desestimar oportunidad</h3>
        <p className="mt-1 text-sm text-[#6b7280]">¿Por qué descartás esta oportunidad?</p>

        <div className="mt-4 space-y-2">
          {DISMISS_REASONS.map((r) => (
            <label key={r} className="flex cursor-pointer items-center gap-2 text-sm text-[#0c1e3c]">
              <input
                type="radio"
                name="dismiss-reason"
                value={r}
                checked={reason === r}
                onChange={() => setReason(r)}
                className="accent-[#06b6d4]"
              />
              {r}
            </label>
          ))}
        </div>

        <label className="mt-4 block text-sm font-medium text-[#6b7280]">
          Comentarios adicionales (opcional)
          <textarea
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            rows={3}
            className="mt-1 w-full rounded-lg border border-[#e0f2fe] px-3 py-2 text-sm text-[#0c1e3c] focus:border-[#06b6d4] focus:outline-none"
          />
        </label>

        <div className="mt-5 flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={isPending}>
            Cancelar
          </Button>
          <Button
            variant="danger"
            onClick={() => onConfirm(reason, comment)}
            disabled={isPending || !reason}
          >
            Desestimar oportunidad
          </Button>
        </div>
      </div>
    </div>
  )
}
