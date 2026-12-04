'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { RegistrationStatus, UserRole } from '@prisma/client'
import { Button } from '@/components/ui/button'
import { Toast, type ToastType } from '@/components/ui/toast'
import {
  setCompanyRegistrationStatus,
  setUserRole,
  resetUserPassword,
  triggerCompanyPipeline,
  triggerAllPipelines,
} from '@/lib/actions/admin'
import { enterAdminView } from '@/lib/actions/company-selection'

type ToastState = { message: string; type: ToastType } | null

function useToast(): [ToastState, (t: ToastState) => void, () => void] {
  const [toast, setToast] = useState<ToastState>(null)
  return [toast, setToast, () => setToast(null)]
}

export function CompanyStatusToggle({
  companyId,
  status,
}: {
  companyId: string
  status: RegistrationStatus
}) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [toast, setToast, clearToast] = useToast()

  const suspended = status === 'SUSPENDED'
  const nextStatus: RegistrationStatus = suspended ? 'ACTIVE' : 'SUSPENDED'

  function handleToggle() {
    startTransition(async () => {
      try {
        const result = await setCompanyRegistrationStatus(companyId, nextStatus)
        if (!result.ok) {
          setToast({ message: result.message, type: 'error' })
          return
        }
        router.refresh()
      } catch {
        setToast({ message: 'No se pudo cambiar el estado', type: 'error' })
      }
    })
  }

  return (
    <>
      <Button
        variant={suspended ? 'primary' : 'danger'}
        size="xs"
        onClick={handleToggle}
        disabled={isPending}
      >
        {suspended ? 'Activar' : 'Suspender'}
      </Button>
      {toast && <Toast message={toast.message} type={toast.type} onClose={clearToast} />}
    </>
  )
}

/** Open the company read-only as platform admin ("ver como"). */
export function ViewAsButton({ companyId }: { companyId: string }) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [toast, setToast, clearToast] = useToast()

  function handleView() {
    startTransition(async () => {
      try {
        const result = await enterAdminView(companyId)
        if (!result.ok) {
          setToast({ message: result.message, type: 'error' })
          return
        }
        router.push('/tablero')
        router.refresh()
      } catch {
        setToast({ message: 'No se pudo abrir la empresa', type: 'error' })
      }
    })
  }

  return (
    <>
      <Button variant="secondary" size="xs" onClick={handleView} disabled={isPending}>
        <i className="ti ti-eye" aria-hidden />
        Ver como
      </Button>
      {toast && <Toast message={toast.message} type={toast.type} onClose={clearToast} />}
    </>
  )
}

export function CompanyRunButton({ companyId }: { companyId: string }) {
  const [isPending, startTransition] = useTransition()
  const [toast, setToast, clearToast] = useToast()

  function handleRun() {
    startTransition(async () => {
      try {
        const result = await triggerCompanyPipeline(companyId)
        if (!result.ok) {
          setToast({ message: result.message, type: 'error' })
          return
        }
        setToast({ message: 'Criba iniciada', type: 'success' })
      } catch {
        setToast({ message: 'No se pudo iniciar la criba', type: 'error' })
      }
    })
  }

  return (
    <>
      <Button
        variant="secondary"
        size="xs"
        onClick={handleRun}
        disabled={isPending}
        aria-label="Correr la criba"
        title="Correr la criba"
      >
        <i className={isPending ? 'ti ti-loader-2 animate-spin' : 'ti ti-player-play'} aria-hidden />
      </Button>
      {toast && <Toast message={toast.message} type={toast.type} onClose={clearToast} />}
    </>
  )
}

export function UserRoleToggle({ userId, role }: { userId: string; role: UserRole }) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [toast, setToast, clearToast] = useToast()

  const nextRole: UserRole = role === 'ADMIN' ? 'USER' : 'ADMIN'

  function handleToggle() {
    startTransition(async () => {
      try {
        const result = await setUserRole(userId, nextRole)
        if (!result.ok) {
          setToast({ message: result.message, type: 'error' })
          return
        }
        router.refresh()
      } catch {
        setToast({ message: 'No se pudo cambiar el rol', type: 'error' })
      }
    })
  }

  return (
    <>
      <Button variant="secondary" size="xs" onClick={handleToggle} disabled={isPending}>
        {role === 'ADMIN' ? 'Hacer USER' : 'Hacer ADMIN'}
      </Button>
      {toast && <Toast message={toast.message} type={toast.type} onClose={clearToast} />}
    </>
  )
}

export function UserResetPasswordButton({ userId }: { userId: string }) {
  const [isPending, startTransition] = useTransition()
  const [toast, setToast, clearToast] = useToast()

  function handleReset() {
    if (!window.confirm('¿Resetear la contraseña de este usuario? Se le enviará una temporal por email.')) {
      return
    }
    startTransition(async () => {
      try {
        const result = await resetUserPassword(userId)
        if (!result.ok) {
          setToast({ message: result.message, type: 'error' })
          return
        }
        setToast({ message: 'Contraseña reseteada y email enviado', type: 'success' })
      } catch {
        setToast({ message: 'No se pudo resetear la contraseña', type: 'error' })
      }
    })
  }

  return (
    <>
      <Button variant="secondary" size="xs" onClick={handleReset} disabled={isPending}>
        {isPending ? 'Reseteando…' : 'Resetear contraseña'}
      </Button>
      {toast && <Toast message={toast.message} type={toast.type} onClose={clearToast} />}
    </>
  )
}

export function RunAllButton() {
  const [isPending, startTransition] = useTransition()
  const [toast, setToast, clearToast] = useToast()

  function handleRunAll() {
    startTransition(async () => {
      try {
        const result = await triggerAllPipelines()
        if (!result.ok) {
          setToast({ message: result.message, type: 'error' })
          return
        }
        setToast({ message: 'Criba iniciada para todas las empresas', type: 'success' })
      } catch {
        setToast({ message: 'No se pudo iniciar la criba', type: 'error' })
      }
    })
  }

  return (
    <>
      <Button onClick={handleRunAll} disabled={isPending}>
        {isPending ? 'Iniciando…' : 'Correr la criba para todas las empresas'}
      </Button>
      {toast && <Toast message={toast.message} type={toast.type} onClose={clearToast} />}
    </>
  )
}
