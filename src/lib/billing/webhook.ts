// PAG1.5: the Mercado Pago webhook, independent of Next (route.ts adapts it).
// Every request leaves exactly one log line, so "Mercado Pago sent nothing"
// and "we rejected it" can be told apart:
//   [CRIBAL][BILLING] webhook type=<type> id=<resource id> resultado=<result>
// result: procesado | omitido | duplicado | firma inválida | ignorado (sin
// tipo o id) | guardado (cobro deshabilitado) | error. Nothing sensitive is
// logged (no body, headers or signature).

import { verifyMpSignature } from './signature'
import { parseNotification, type Notification } from './processor'

const TAG = '[CRIBAL][BILLING]'

export interface WebhookRequest {
  query: Record<string, string>
  raw: string
  signature: string | null
  requestId: string | null
}

export interface WebhookDeps {
  secret: string
  enabled: boolean
  record: (notification: Notification, payload: unknown) => Promise<{ id: string; duplicate: boolean }>
  process: (eventId: string) => Promise<'processed' | 'skipped' | 'failed'>
  log: (line: string) => void
}

export type WebhookResult =
  | 'procesado'
  | 'omitido'
  | 'duplicado'
  | 'firma inválida'
  | 'ignorado (sin tipo o id)'
  | 'guardado (cobro deshabilitado)'
  | 'error'

export function webhookLogLine(notification: Pick<Notification, 'type' | 'dataId'> | null, result: WebhookResult, detail = ''): string {
  return `${TAG} webhook type=${notification?.type ?? '?'} id=${notification?.dataId ?? '?'} resultado=${result}${detail ? ` (${detail})` : ''}`
}

/**
 * Answer a notification. A valid new one is stored and answered right away;
 * its processing continues after the answer (`processing`, awaited by tests)
 * and logs its own result. A failure is retried by the daily job.
 */
export async function handleMpWebhook(
  req: WebhookRequest,
  deps: WebhookDeps
): Promise<{ status: number; body: Record<string, unknown>; processing: Promise<void> | null }> {
  let body: unknown = null
  try {
    body = req.raw ? JSON.parse(req.raw) : null
  } catch {
    body = null
  }
  const notification = parseNotification(body, req.query)
  const valid = verifyMpSignature({
    signature: req.signature,
    requestId: req.requestId,
    dataId: req.query['data.id'] ?? notification?.dataId ?? null,
    secret: deps.secret,
  })
  if (!valid) {
    deps.log(webhookLogLine(notification, 'firma inválida', deps.secret ? '' : 'falta MP_WEBHOOK_SECRET'))
    return { status: 401, body: { ok: false }, processing: null }
  }
  if (!notification) {
    deps.log(webhookLogLine(null, 'ignorado (sin tipo o id)'))
    return { status: 200, body: { ok: true, ignored: true }, processing: null }
  }
  let event: { id: string; duplicate: boolean }
  try {
    event = await deps.record(notification, { body, query: req.query })
  } catch (error) {
    // Not stored: Mercado Pago retries a non-200 answer.
    deps.log(webhookLogLine(notification, 'error', `no se pudo guardar: ${error instanceof Error ? error.message : String(error)}`))
    return { status: 500, body: { ok: false }, processing: null }
  }
  if (event.duplicate) {
    deps.log(webhookLogLine(notification, 'duplicado'))
    return { status: 200, body: { ok: true }, processing: null }
  }
  if (!deps.enabled) {
    deps.log(webhookLogLine(notification, 'guardado (cobro deshabilitado)'))
    return { status: 200, body: { ok: true }, processing: null }
  }
  const processing = deps
    .process(event.id)
    .then((result) => {
      const label: WebhookResult = result === 'processed' ? 'procesado' : result === 'failed' ? 'error' : 'omitido'
      deps.log(webhookLogLine(notification, label, result === 'failed' ? 'se reintenta en el job diario' : ''))
    })
    .catch((error: unknown) => {
      deps.log(webhookLogLine(notification, 'error', error instanceof Error ? error.message : String(error)))
    })
  return { status: 200, body: { ok: true }, processing }
}
