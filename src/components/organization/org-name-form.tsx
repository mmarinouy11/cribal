'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { renameOrganization } from '@/lib/actions/organization'
import { Button } from '@/components/ui/button'
import { Toast, type ToastType } from '@/components/ui/toast'

/**
 * Inline editor of the organization name (OWNER/ADMIN). `disabled` (read-only
 * plan, or no MANAGE_ORG) disables the whole form, as in Configuración.
 */
export function OrgNameForm({
  organizationId,
  initialName,
  disabled = false,
}: {
  organizationId: string
  initialName: string
  disabled?: boolean
}) {
  const router = useRouter()
  const [name, setName] = useState(initialName)
  const [saved, setSaved] = useState(initialName)
  const [isPending, startTransition] = useTransition()
  const [toast, setToast] = useState<{ message: string; type: ToastType } | null>(null)

  function save(e: React.FormEvent) {
    e.preventDefault()
    startTransition(async () => {
      try {
        const result = await renameOrganization(organizationId, name)
        if (!result.ok) {
          setToast({ message: result.message, type: 'error' })
          return
        }
        setName(result.data.name)
        setSaved(result.data.name)
        setToast({ message: 'Nombre guardado', type: 'success' })
        router.refresh()
      } catch {
        setToast({ message: 'No se pudo guardar el nombre', type: 'error' })
      }
    })
  }

  return (
    <form onSubmit={save}>
      <fieldset disabled={disabled} className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center">
        <label htmlFor="org-name" className="sr-only">
          Nombre de la organización
        </label>
        <input
          id="org-name"
          value={name}
          maxLength={120}
          onChange={(e) => setName(e.target.value)}
          className="w-full rounded-lg border border-[#e0f2fe] px-3 py-2 text-sm text-[#0c1e3c] focus:border-[#06b6d4] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#f8fafc] disabled:text-[#64748b] sm:max-w-sm"
        />
        <Button type="submit" variant="secondary" size="sm" disabled={isPending || name.trim() === saved || !name.trim()}>
          {isPending ? 'Guardando…' : 'Guardar'}
        </Button>
      </fieldset>
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </form>
  )
}
