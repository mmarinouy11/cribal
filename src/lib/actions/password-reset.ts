'use server'

import { headers } from 'next/headers'
import bcrypt from 'bcryptjs'
import { prisma } from '@/lib/db/prisma'
import { getSiteUrl } from '@/lib/site-url'
import { sendPasswordResetLinkEmail } from '@/lib/email/password-reset'
import { createRateLimiter } from '@/lib/rate-limit'
import { hashResetToken, isResetTokenUsable } from '@/lib/auth/password-reset-token'
import {
  performPasswordReset,
  performPasswordResetRequest,
  type RequestResetResult,
  type ResetPasswordResult,
} from '@/lib/auth/password-reset-core'

// Public, self-service password reset. Thin adapter: it supplies prisma, the
// request IP, the mailer and the rate limiters to the pure core, which holds the
// no-enumeration and single-use logic.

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

export async function requestPasswordReset(emailRaw: string): Promise<RequestResetResult> {
  const ip = clientIp()
  return performPasswordResetRequest(emailRaw, {
    isIpLimited: () => ipLimiter.check(ip),
    isEmailLimited: (email) => emailLimiter.check(email),
    findUserByEmail: (email) =>
      prisma.user.findUnique({
        where: { email },
        select: { id: true, email: true, name: true },
      }),
    invalidateUserTokens: async (userId) => {
      await prisma.passwordResetToken.updateMany({
        where: { userId, usedAt: null },
        data: { usedAt: new Date() },
      })
    },
    storeToken: async (userId, tokenHash, expiresAt) => {
      await prisma.passwordResetToken.create({ data: { tokenHash, userId, expiresAt } })
    },
    sendLink: (to, userName, rawToken) =>
      sendPasswordResetLinkEmail({ to, userName, resetUrl: `${getSiteUrl()}/recuperar/${rawToken}` }),
  })
}

/**
 * Whether a raw token currently maps to a usable (unused, unexpired) token.
 * Used by the reset page to show the form or an "expired" notice up front.
 */
export async function isResetTokenValid(rawToken: string): Promise<boolean> {
  if (!rawToken) return false
  const token = await prisma.passwordResetToken.findUnique({
    where: { tokenHash: hashResetToken(rawToken) },
    select: { expiresAt: true, usedAt: true },
  })
  return isResetTokenUsable(token)
}

export async function resetPassword(
  rawToken: string,
  newPassword: string
): Promise<ResetPasswordResult> {
  return performPasswordReset(rawToken ? hashResetToken(rawToken) : '', newPassword, {
    findTokenByHash: (tokenHash) =>
      prisma.passwordResetToken.findUnique({
        where: { tokenHash },
        select: { id: true, userId: true, expiresAt: true, usedAt: true },
      }),
    consumeToken: async (id) => {
      const consumed = await prisma.passwordResetToken.updateMany({
        where: { id, usedAt: null },
        data: { usedAt: new Date() },
      })
      return consumed.count > 0
    },
    setPassword: async (userId, newPasswordPlain) => {
      const passwordHash = await bcrypt.hash(newPasswordPlain, 12)
      await prisma.user.update({ where: { id: userId }, data: { passwordHash } })
    },
  })
}
