import { ForbiddenError, NO_ACCESS_MESSAGE, ReadOnlyError, UnauthorizedError } from './errors'

// Server actions return their outcome instead of throwing to the client: in
// production Next replaces a thrown error's message with a generic English text
// ("An error occurred in the Server Components render…"). Access errors and
// expected business failures become a typed result with a Spanish message the
// UI shows as a toast. Only truly unexpected errors are still thrown (and end in
// a generic Spanish message on the client or in app/(dashboard)/error.tsx).

export type ActionErrorCode =
  /** Signed in, but no (or not enough) access to the company. */
  | 'FORBIDDEN'
  /** No session, or the session's user no longer exists. */
  | 'UNAUTHORIZED'
  /** The record does not exist (or not for this company). */
  | 'NOT_FOUND'
  /** A business rule refused the request (e.g. an invalid status change). */
  | 'INVALID'
  /** The operation ran but failed (AI, external service). */
  | 'FAILED'
  /** The organization's plan is read-only (trial over, not activated). */
  | 'READ_ONLY'

export interface ActionFailure {
  ok: false
  code: ActionErrorCode
  message: string
}

export type ActionResult<T = void> = { ok: true; data: T } | ActionFailure

export const ACCESS_MESSAGES = {
  FORBIDDEN: NO_ACCESS_MESSAGE,
  UNAUTHORIZED: 'Tu sesión venció, volvé a entrar.',
  NOT_FOUND: 'No encontramos lo que buscabas.',
} as const

/** The record does not exist, or is not visible to the caller. */
export class NotFoundError extends Error {
  constructor(message: string = ACCESS_MESSAGES.NOT_FOUND) {
    super(message)
    this.name = 'NotFoundError'
  }
}

/** An expected, user-facing refusal or failure; `message` is shown as is (Spanish). */
export class ActionError extends Error {
  constructor(
    readonly code: 'INVALID' | 'FAILED',
    message: string
  ) {
    super(message)
    this.name = 'ActionError'
  }
}

export function ok(): ActionResult<void>
export function ok<T>(data: T): ActionResult<T>
export function ok<T>(data?: T): ActionResult<T | undefined> {
  return { ok: true, data }
}

export function fail(code: ActionErrorCode, message?: string): ActionFailure {
  const fallback =
    code === 'FORBIDDEN' || code === 'UNAUTHORIZED' || code === 'NOT_FOUND'
      ? ACCESS_MESSAGES[code]
      : 'No se pudo completar la acción.'
  return { ok: false, code, message: message ?? fallback }
}

/**
 * Map a thrown error to a result. Access errors always use the fixed Spanish
 * messages (never the error text); null for anything unexpected.
 */
export function toActionFailure(error: unknown): ActionFailure | null {
  if (error instanceof UnauthorizedError) return fail('UNAUTHORIZED')
  if (error instanceof ReadOnlyError) return fail('READ_ONLY', error.message)
  if (error instanceof ForbiddenError) return fail('FORBIDDEN')
  if (error instanceof NotFoundError) return fail('NOT_FOUND', error.message)
  if (error instanceof ActionError) return fail(error.code, error.message)
  return null
}

/**
 * Run an action body and return its result: expected errors become a failure,
 * unexpected ones are rethrown. Use inside every exported server action.
 */
export async function runAction<T>(body: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await body() }
  } catch (error) {
    const failure = toActionFailure(error)
    if (failure) return failure
    throw error
  }
}
