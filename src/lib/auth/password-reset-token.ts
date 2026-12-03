import { createHash, randomBytes } from 'crypto'

// Pure, DB-free helpers for the self-service password-reset token. The raw token
// is e-mailed to the user; only its SHA-256 hash is ever stored, so a database
// leak cannot be replayed as a working reset link.

/** How long a reset link stays valid. */
export const RESET_TOKEN_TTL_MS = 60 * 60 * 1000 // 1 hour

/** Minimum password length, matching the registration form. */
export const PASSWORD_MIN_LENGTH = 8

/**
 * The single response shown for every reset request, whether or not the email
 * belongs to an account. Keeping it constant prevents user enumeration.
 */
export const GENERIC_RESET_MESSAGE =
  'Si el email existe, te enviamos un enlace para restablecer tu contraseña.'

/** SHA-256 hex digest of a raw token (what we persist and look up by). */
export function hashResetToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex')
}

/** A fresh random token plus its stored hash. */
export function generateResetToken(): { raw: string; hash: string } {
  const raw = randomBytes(32).toString('base64url')
  return { raw, hash: hashResetToken(raw) }
}

/** The expiry instant for a token created at `from`. */
export function resetTokenExpiry(from: Date = new Date()): Date {
  return new Date(from.getTime() + RESET_TOKEN_TTL_MS)
}

export interface ResetTokenState {
  expiresAt: Date
  usedAt: Date | null
}

/**
 * Whether a token can still be used to reset a password: it exists, has not been
 * consumed, and has not expired. Single use + time limit in one pure check.
 */
export function isResetTokenUsable(
  token: ResetTokenState | null | undefined,
  now: Date = new Date()
): boolean {
  if (!token) return false
  if (token.usedAt !== null) return false
  return token.expiresAt.getTime() > now.getTime()
}
