import {
  GENERIC_RESET_MESSAGE,
  PASSWORD_MIN_LENGTH,
  generateResetToken,
  isResetTokenUsable,
  resetTokenExpiry,
  type ResetTokenState,
} from './password-reset-token'

// Pure orchestration for the password-reset flow, with all I/O injected. Keeping
// it free of prisma/next imports lets the no-enumeration and single-use
// guarantees be unit-tested; the server action supplies the real dependencies.

export interface RequestResetResult {
  ok: boolean
  message: string
}

export interface ResetPasswordResult {
  ok: boolean
  error?: string
}

/** The one response every request produces, so existence never leaks. */
export function genericResetResponse(): RequestResetResult {
  return { ok: true, message: GENERIC_RESET_MESSAGE }
}

export interface ResetUser {
  id: string
  email: string
  name: string | null
}

export interface RequestResetDeps {
  /** True when the caller's IP is over its limit. */
  isIpLimited: () => boolean
  /** True when this (normalized) email is over its limit. */
  isEmailLimited: (email: string) => boolean
  findUserByEmail: (email: string) => Promise<ResetUser | null>
  /** Invalidate the user's earlier unused tokens so only the newest link works. */
  invalidateUserTokens: (userId: string) => Promise<void>
  storeToken: (userId: string, tokenHash: string, expiresAt: Date) => Promise<void>
  sendLink: (to: string, userName: string, rawToken: string) => Promise<void>
  now?: () => Date
}

/**
 * Start a reset. Returns the generic message in every case — rate limited,
 * unknown email, or success — so the response cannot be used to probe which
 * emails have accounts. A found user gets a fresh single-use token emailed.
 */
export async function performPasswordResetRequest(
  emailRaw: string,
  deps: RequestResetDeps
): Promise<RequestResetResult> {
  const email = emailRaw.trim().toLowerCase()
  if (deps.isIpLimited() || !email || deps.isEmailLimited(email)) {
    return genericResetResponse()
  }

  const user = await deps.findUserByEmail(email)
  if (!user) return genericResetResponse()

  await deps.invalidateUserTokens(user.id)
  const { raw, hash } = generateResetToken()
  await deps.storeToken(user.id, hash, resetTokenExpiry(deps.now?.()))

  try {
    await deps.sendLink(user.email, user.name ?? user.email, raw)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[CRIBAL][RESET] No se pudo enviar el enlace a ${user.email}: ${message}`)
  }

  return genericResetResponse()
}

export interface StoredResetToken extends ResetTokenState {
  id: string
  userId: string
}

export interface PerformResetDeps {
  findTokenByHash: (tokenHash: string) => Promise<StoredResetToken | null>
  /** Mark the token used only if still unused; returns true iff this call won. */
  consumeToken: (id: string) => Promise<boolean>
  setPassword: (userId: string, newPassword: string) => Promise<void>
  now?: () => Date
}

const INVALID_TOKEN: ResetPasswordResult = {
  ok: false,
  error: 'El enlace no es válido o expiró. Pedí uno nuevo.',
}

/**
 * Finish a reset: enforce the minimum length, require a usable token, then
 * atomically consume it and set the new password. The guarded consume makes a
 * token strictly single-use even under concurrent submits.
 */
export async function performPasswordReset(
  rawTokenHash: string,
  newPassword: string,
  deps: PerformResetDeps
): Promise<ResetPasswordResult> {
  if (!newPassword || newPassword.length < PASSWORD_MIN_LENGTH) {
    return {
      ok: false,
      error: `La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres.`,
    }
  }
  if (!rawTokenHash) return INVALID_TOKEN

  const token = await deps.findTokenByHash(rawTokenHash)
  if (!isResetTokenUsable(token, deps.now?.()) || !token) return INVALID_TOKEN

  const won = await deps.consumeToken(token.id)
  if (!won) return INVALID_TOKEN

  await deps.setPassword(token.userId, newPassword)
  return { ok: true }
}
