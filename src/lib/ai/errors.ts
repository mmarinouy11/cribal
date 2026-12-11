// Classify and log errors from the Anthropic API so failures are visible
// (billing, rate limits, outages) instead of looking like "no results". Never
// logs or exposes API keys — only the error type, HTTP status and message.

export type AiErrorType =
  | 'billing' // credit balance too low / billing problem
  | 'auth' // 401 / 403: invalid or revoked API key, no permission
  | 'rate_limit' // 429
  | 'overloaded' // 5xx / 529 / unavailable
  | 'timeout' // no answer: timeout or connection lost
  | 'invalid_request' // other 4xx
  | 'truncated' // response hit max_tokens — output was cut off
  | 'parse_error' // response could not be parsed into the expected shape
  | 'unknown'

export interface ClassifiedAiError {
  type: AiErrorType
  httpStatus: number | null
  message: string
}

/** A classified, fatal AI failure thrown so a caller (e.g. the pipeline) can react. */
export class AiServiceError extends Error {
  readonly type: AiErrorType
  readonly httpStatus: number | null
  constructor(classified: ClassifiedAiError) {
    super(classified.message)
    this.name = 'AiServiceError'
    this.type = classified.type
    this.httpStatus = classified.httpStatus
  }
}

function getHttpStatus(error: unknown): number | null {
  if (error && typeof error === 'object' && 'status' in error) {
    const status = (error as { status: unknown }).status
    if (typeof status === 'number') return status
  }
  return null
}

function getName(error: unknown): string {
  return error && typeof error === 'object' && 'name' in error && typeof (error as { name: unknown }).name === 'string'
    ? (error as { name: string }).name
    : ''
}

function getMessage(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message: unknown }).message
    if (typeof message === 'string') return message
  }
  return String(error)
}

/** Map any thrown value from an Anthropic call to a typed classification. */
export function classifyAiError(error: unknown): ClassifiedAiError {
  const httpStatus = getHttpStatus(error)
  const message = getMessage(error)

  const name = getName(error)

  if (/credit balance|billing|insufficient|too low/i.test(message)) {
    return { type: 'billing', httpStatus, message }
  }
  if (httpStatus === 401 || httpStatus === 403 || name === 'AuthenticationError' || name === 'PermissionDeniedError') {
    return { type: 'auth', httpStatus, message }
  }
  if (httpStatus === 429) return { type: 'rate_limit', httpStatus, message }
  if ((httpStatus !== null && httpStatus >= 500) || /overloaded/i.test(message)) return { type: 'overloaded', httpStatus, message }
  if (
    name === 'APIConnectionTimeoutError' ||
    name === 'APIConnectionError' ||
    /timed? ?out|timeout|connection error|ECONNRESET|ETIMEDOUT|ENOTFOUND|socket hang up|fetch failed/i.test(message)
  ) {
    return { type: 'timeout', httpStatus, message }
  }
  if (httpStatus !== null && httpStatus >= 400) return { type: 'invalid_request', httpStatus, message }
  return { type: 'unknown', httpStatus, message }
}

/**
 * A failure of the provider, not of the answer: no credit, a bad key,
 * throttling, an outage or no answer at all. Such a failure never replaces
 * good data (the conditions keep their previous version) and is retried
 * later; a bad answer goes through the repair logic instead.
 */
export function isProviderError(type: AiErrorType): boolean {
  return type === 'billing' || type === 'auth' || type === 'rate_limit' || type === 'overloaded' || type === 'timeout'
}

/** Failures only an admin can fix (credit, API key): no automatic retries, and an alert. */
export function needsAdmin(type: AiErrorType): boolean {
  return type === 'billing' || type === 'auth'
}

/** Who is told about a credit / auth failure (the admin alert; replaced in tests). */
type CreditAlertSender = (context: string, classified: ClassifiedAiError) => Promise<void>

const defaultCreditAlert: CreditAlertSender = async (context, classified) => {
  // Without a database (unit tests, scripts without env) there is nowhere to dedupe: log only.
  if (!process.env.DATABASE_URL) return
  const { sendAnthropicCreditAlert } = await import('@/lib/email/admin-alert')
  await sendAnthropicCreditAlert(context, classified)
}

let creditAlert: CreditAlertSender = defaultCreditAlert

/** Tests: replace (or restore with null) the credit / auth alert sender. */
export function setCreditAlertSender(sender: CreditAlertSender | null): void {
  creditAlert = sender ?? defaultCreditAlert
}

/**
 * Classify, log with the [CRIBAL][AI] prefix (no keys), and return the result.
 * A credit / auth failure — anywhere in the app: criba, conditions, market,
 * proposal, chat — also alerts the admin (at most once every 6 h). Never throws.
 */
export function logAiError(context: string, error: unknown): ClassifiedAiError {
  const classified = classifyAiError(error)
  console.error(
    `[CRIBAL][AI] ${context} — tipo=${classified.type} http=${classified.httpStatus ?? 'n/a'} msg=${classified.message}`
  )
  if (needsAdmin(classified.type)) {
    void creditAlert(context, classified).catch((alertError: unknown) => {
      const message = alertError instanceof Error ? alertError.message : String(alertError)
      console.error(`[CRIBAL][ADMIN] No se pudo avisar la falta de crédito: ${message}`)
    })
  }
  return classified
}

/**
 * Infrastructure failures that should fail a pipeline run (as opposed to a
 * malformed single response, which can be skipped): no credit, throttling, or
 * the service being down.
 */
export function isFatalAiError(type: AiErrorType): boolean {
  return type === 'billing' || type === 'auth' || type === 'rate_limit' || type === 'overloaded'
}

/** Short Spanish reason for the dashboard "Última ejecución" failure line. */
export function aiErrorReason(type: AiErrorType): string {
  switch (type) {
    case 'billing':
      return 'servicio de IA sin crédito'
    case 'auth':
      return 'clave del servicio de IA inválida'
    case 'rate_limit':
      return 'límite de la API de IA alcanzado'
    case 'overloaded':
      return 'servicio de IA no disponible'
    case 'timeout':
      return 'el servicio de IA no respondió'
    case 'invalid_request':
      return 'error en la solicitud de IA'
    case 'truncated':
      return 'respuesta de IA incompleta'
    case 'parse_error':
      return 'respuesta de IA ilegible'
    default:
      return 'error de IA'
  }
}
