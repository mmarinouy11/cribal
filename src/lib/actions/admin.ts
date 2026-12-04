'use server'

import { randomBytes } from 'crypto'
import { revalidatePath } from 'next/cache'
import bcrypt from 'bcryptjs'
import { RegistrationStatus, UserRole } from '@prisma/client'
import { getRequestContext } from '@/lib/authz/request-context'
import { requirePlatformAdmin } from '@/lib/authz/guards'
import { prisma } from '@/lib/db/prisma'
import { runPipeline, runPipelineAllCompanies } from '@/lib/pipeline'
import { sendPasswordResetEmail } from '@/lib/email/password-reset'
import {
  ActionError,
  NotFoundError,
  runAction,
  type ActionResult,
} from '@/lib/authz/action-result'

/** Platform staff only — role reloaded from the database on every call. */
async function requireAdmin(): Promise<void> {
  requirePlatformAdmin(await getRequestContext())
}

function isValidRegistrationStatus(value: string): value is RegistrationStatus {
  return Object.values(RegistrationStatus).includes(value as RegistrationStatus)
}

export async function setCompanyRegistrationStatus(
  companyId: string,
  status: string
): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin()
    if (!isValidRegistrationStatus(status)) throw new ActionError('INVALID', 'Estado inválido')

    await prisma.companyConfig.update({
      where: { id: companyId },
      // Suspended companies are also excluded from scheduled runs.
      data: { registrationStatus: status, isActive: status !== 'SUSPENDED' },
  })

  revalidatePath('/admin')
  })
}

export async function setUserRole(userId: string, role: string): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin()
    if (!Object.values(UserRole).includes(role as UserRole)) {
      throw new ActionError('INVALID', 'Rol inválido')
    }

    await prisma.user.update({
      where: { id: userId },
      data: { role: role as UserRole },
  })

  revalidatePath('/admin')
  })
}

export async function resetUserPassword(userId: string): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin()

    const user = await prisma.user.findUnique({ where: { id: userId } })
    if (!user) throw new NotFoundError('No encontramos ese usuario.')

    // Generate a URL-safe temporary password.
    const tempPassword = randomBytes(9).toString('base64url')
    const passwordHash = await bcrypt.hash(tempPassword, 12)

    await prisma.user.update({ where: { id: userId }, data: { passwordHash } })

    try {
      await sendPasswordResetEmail({
        to: user.email,
        userName: user.name ?? user.email,
        tempPassword,
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error(`[CRIBAL][ADMIN] Error enviando reseteo a ${user.email}: ${message}`)
      throw new ActionError('FAILED', 'La contraseña se restableció pero el email no pudo enviarse')
    }

    revalidatePath('/admin')
  })
}

export async function triggerCompanyPipeline(companyId: string): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin()

    runPipeline(companyId).catch((error) => {
      const message = error instanceof Error ? error.message : String(error)
      console.error(`[CRIBAL][ADMIN] Error en pipeline (companyId=${companyId}): ${message}`)
  })
  })
}

export async function triggerAllPipelines(): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin()

    runPipelineAllCompanies('manual').catch((error) => {
      const message = error instanceof Error ? error.message : String(error)
      console.error(`[CRIBAL][ADMIN] Error en pipeline de todas las empresas: ${message}`)
  })
  })
}
