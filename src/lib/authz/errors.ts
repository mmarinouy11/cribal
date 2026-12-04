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

export const READ_ONLY_MESSAGE = 'Tu prueba terminó. Activá tu plan para seguir.'

/**
 * The organization's subscription is read-only (trial over, EXPIRED,
 * CANCELED): reads keep working, every write is refused. A ForbiddenError, so
 * every existing "no access" path also stops it.
 */
export class ReadOnlyError extends ForbiddenError {
  constructor(message = READ_ONLY_MESSAGE) {
    super(message)
    this.name = 'ReadOnlyError'
  }
}
