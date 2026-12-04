// Typed authorization errors. Messages are user-facing Spanish; code should
// branch on the class (instanceof), never on the message.

export const NO_ACCESS_MESSAGE = 'No tenés acceso a esta empresa.'

/** No session, or the session's user no longer exists. */
export class UnauthorizedError extends Error {
  constructor(message = 'No autorizado') {
    super(message)
    this.name = 'UnauthorizedError'
  }
}

/** Signed in, but without (enough) access to the requested company/org. */
export class ForbiddenError extends Error {
  constructor(message = NO_ACCESS_MESSAGE) {
    super(message)
    this.name = 'ForbiddenError'
  }
}


/**
 * For actions that return `{ error }` instead of throwing: the Spanish message
 * for an authorization error, or null when `error` is something else (rethrow).
 */
export function accessErrorMessage(error: unknown): string | null {
  if (error instanceof ForbiddenError) return NO_ACCESS_MESSAGE
  if (error instanceof UnauthorizedError) return 'No autorizado'
  return null
}
