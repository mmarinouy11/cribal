'use server'

import { randomBytes } from 'crypto'
import { revalidatePath } from 'next/cache'
import { cleanInvoiceRef } from '@/lib/billing/invoice'
import bcrypt from 'bcryptjs'
import { RegistrationStatus, UserRole } from '@prisma/client'
import { getRequestContext } from '@/lib/authz/request-context'
import { requirePlatformAdmin } from '@/lib/authz/guards'
import { prisma } from '@/lib/db/prisma'
import { runPipeline, runPipelineAllCompanies } from '@/lib/pipeline'
import { sendPasswordResetEmail } from '@/lib/email/password-reset'
import {
  applyAdminOperation,
  operationLabel,
  parseOperation,
  type SubscriptionOperation,
} from '@/lib/subscriptions/admin-ops'
import { initialSubscription, kindForPlan, planForKind } from '@/lib/subscriptions/rules'
import {
  ActionError,
  NotFoundError,
  runAction,
  type ActionResult,
} from '@/lib/authz/action-result'

/** Platform staff only — role reloaded from the database on every call. */
async function requireAdmin(): Promise<string> {
  const ctx = await getRequestContext()
  requirePlatformAdmin(ctx)
  return ctx.userId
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

/**
 * Manage an organization's subscription by hand (no payments yet): activate,
 * extend / edit the trial, courtesy flag, plan, cancel, reactivate. Platform
 * ADMIN only (DB role re-checked on every call). Logged [CRIBAL][SUBS].
 */
export async function manageSubscription(
  organizationId: string,
  rawOperation: SubscriptionOperation
): Promise<ActionResult> {
  return runAction(async () => {
    const adminId = await requireAdmin()
    const operation = parseOperation(rawOperation)
    if (!operation) throw new ActionError('INVALID', 'Operación inválida')
    const org = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, kind: true, subscription: true },
    })
    if (!org) throw new NotFoundError('No encontramos esa organización.')
    const now = new Date()
    // Legacy organization without subscription: start from a trial for its kind.
    const sub =
      org.subscription ??
      (await prisma.subscription.create({
        data: { organizationId: org.id, ...initialSubscription(planForKind(org.kind), now) },
      }))
    const result = applyAdminOperation(sub, operation, now)
    if (!result.ok) throw new ActionError('INVALID', result.message)

    await prisma.$transaction(async (tx) => {
      await tx.subscription.update({ where: { id: sub.id }, data: result.patch })
      // The organization kind follows the plan (EMPRESA / SOCIO / RED).
      if (operation.op === 'changePlan') {
        await tx.organization.update({ where: { id: org.id }, data: { kind: kindForPlan(operation.plan) } })
      }
    })
    console.log(`[CRIBAL][SUBS] admin=${adminId} org=${org.id} ${operationLabel(operation)}`)
    revalidatePath('/admin')
  })
}


/**
 * PAG1: "Marcar como emitida" — the e-factura of an approved card charge was
 * issued by hand (until PAG2 issues them). Platform ADMIN only.
 */
export async function markInvoiceIssued(paymentId: string, reference: string): Promise<ActionResult> {
  return runAction(async () => {
    const adminId = await requireAdmin()
    const ref = cleanInvoiceRef(reference)
    if (!ref) throw new ActionError('INVALID', 'Escribí la referencia de la factura (hasta 80 caracteres).')
    const payment = await prisma.billingPayment.findUnique({
      where: { id: paymentId },
      select: { id: true, status: true, invoiceStatus: true },
    })
    if (!payment) throw new NotFoundError('No encontramos ese pago.')
    if (payment.status !== 'approved') throw new ActionError('INVALID', 'Ese pago no está aprobado.')
    if (payment.invoiceStatus !== 'PENDING') throw new ActionError('INVALID', 'Esa factura ya estaba marcada.')
    await prisma.billingPayment.update({
      where: { id: payment.id },
      data: { invoiceStatus: 'ISSUED', invoiceRef: ref, invoicedAt: new Date() },
    })
    console.log(`[CRIBAL][BILLING] factura emitida payment=${payment.id} ref=${ref} admin=${adminId}`)
    revalidatePath('/admin')
  })
}
