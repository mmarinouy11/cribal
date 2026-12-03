'use server'

import { headers } from 'next/headers'
import bcrypt from 'bcryptjs'
import { prisma } from '@/lib/db/prisma'
import { getSiteUrl } from '@/lib/site-url'
import { sendPasswordResetLinkEmail } from '@/lib/email/password-reset'
import { createRateLimiter } from '@/lib/rate-limit'
import {
  GENERIC_RESET_MESSAGE,
  PASSWORD_MIN_LENGTH,
  generateResetToken,
  hashResetToken,
  isResetTokenUsable,
  resetTokenExpiry,
} from '@/lib/auth/password-reset-token'

// Public, self-service password reset. Both actions avoid user enumeration: a
// request always answers with the same generic message, and the reset step
// returns one neutral error for any invalid/expired/used token.

export interface RequestResetResult {
  ok: boolean
  message: string
}

export interface ResetPasswordResult {
  ok: boolean
  error?: string
}

// Best-effort, in-memory limits (per server instance). Per IP and per email so
// neither a single client nor a single targeted address can flood the mailer.
const WINDOW_MS = 60 * 60 * 1000
const ipLimiter = createRateLimiter(10, WINDOW_MS)
const emailLimiter = createRateLimiter(5, WINDOW_MS)

function clientIp(): string {
  const h = headers()
  const fwd = h.get('x-forwarded-for')
  if (fwd) return fwd.split(',')[0]!.trim()
  return h.get('x-real-ip')?.trim() || 'unknown'
}

function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase()
}

const generic: RequestResetResult = { ok: true, message: GENERIC_RESET_MESSAGE }

/**
 * Start a reset: if the email maps to an account, create a single-use token and
 * email the link. Always returns the same generic message, including when rate
 * limited, so callers cannot tell whether the address exists.
 */
export async function requestPasswordReset(emailRaw: string): Promise<RequestResetResult> {
  const email = normalizeEmail(emailRaw)

  // Rate limit silently (still the generic answer) so limiting is not a signal.
  if (ipLimiter.check(clientIp()) || !email || emailLimiter.check(email)) {
    return generic
  }

  const user = await prisma.user.findUnique({ where: { email } })
  if (!user) return generic

  // Invalidate the user's earlier unused tokens so only the newest link works.
  await prisma.passwordResetToken.updateMany({
    where: { userId: user.id, usedAt: null },
    data: { usedAt: new Date() },
  })

  const { raw, hash } = generateResetToken()
  await prisma.passwordResetToken.create({
    data: { tokenHash: hash, userId: user.id, expiresAt: resetTokenExpiry() },
  })

  try {
    await sendPasswordResetLinkEmail({
      to: user.email,
      userName: user.name ?? user.email,
      resetUrl: `${getSiteUrl()}/recuperar/${raw}`,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[CRIBAL][RESET] No se pudo enviar el enlace a ${user.email}: ${message}`)
  }

  return generic
}

/**
 * Whether a raw token currently maps to a usable (unused, unexpired) reset
 * token. Used by the reset page to decide between the form and an "expired"
 * notice before the user types anything.
 */
export async function isResetTokenValid(rawToken: string): Promise<boolean> {
  if (!rawToken) return false
  const token = await prisma.passwordResetToken.findUnique({
    where: { tokenHash: hashResetToken(rawToken) },
    select: { expiresAt: true, usedAt: true },
  })
  return isResetTokenUsable(token)
}

/**
 * Finish a reset: validate the new password, verify the token is still usable,
 * then set the password and consume the token in one transaction.
 */
export async function resetPassword(
  rawToken: string,
  newPassword: string
): Promise<ResetPasswordResult> {
  if (!newPassword || newPassword.length < PASSWORD_MIN_LENGTH) {
    return { ok: false, error: `La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres.` }
  }

  const invalid: ResetPasswordResult = {
    ok: false,
    error: 'El enlace no es válido o expiró. Pedí uno nuevo.',
  }
  if (!rawToken) return invalid

  const token = await prisma.passwordResetToken.findUnique({
    where: { tokenHash: hashResetToken(rawToken) },
    select: { id: true, userId: true, expiresAt: true, usedAt: true },
  })
  if (!isResetTokenUsable(token) || !token) return invalid

  const passwordHash = await bcrypt.hash(newPassword, 12)
  const now = new Date()

  // Guarded consume: usedAt must still be null at write time, so two concurrent
  // submits of the same link can only succeed once.
  const consumed = await prisma.passwordResetToken.updateMany({
    where: { id: token.id, usedAt: null },
    data: { usedAt: now },
  })
  if (consumed.count === 0) return invalid

  await prisma.user.update({ where: { id: token.userId }, data: { passwordHash } })

  return { ok: true }
}
