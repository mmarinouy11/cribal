import { NextResponse, type NextRequest } from 'next/server'
import { verifyMpSignature } from '@/lib/billing/signature'
import { parseNotification, processEvent, recordNotification } from '@/lib/billing/processor'
import { defaultProcessorDeps } from '@/lib/billing/runtime'

// PAG1: Mercado Pago notifications (configure this URL in the Mercado Pago
// application: https://cribal.uy/api/billing/mp/webhook). Public endpoint,
// authorized by the HMAC signature (MP_WEBHOOK_SECRET). Answers 200 right away
// and processes after; with BILLING_ENABLED=false it still answers 200 (the
// notification is stored, not processed).

export const dynamic = 'force-dynamic'

const TAG = '[CRIBAL][BILLING]'

export async function POST(req: NextRequest) {
  const query = Object.fromEntries(req.nextUrl.searchParams.entries())
  const raw = await req.text()
  let body: unknown = null
  try {
    body = raw ? JSON.parse(raw) : null
  } catch {
    body = null
  }
  const notification = parseNotification(body, query)
  const secret = process.env.MP_WEBHOOK_SECRET ?? ''
  const valid = verifyMpSignature({
    signature: req.headers.get('x-signature'),
    requestId: req.headers.get('x-request-id'),
    dataId: query['data.id'] ?? notification?.dataId ?? null,
    secret,
  })
  if (!valid) {
    console.warn(
      `${TAG} webhook con firma inválida${secret ? '' : ' (falta MP_WEBHOOK_SECRET)'} type=${notification?.type ?? '?'} id=${notification?.dataId ?? '?'}`
    )
    return NextResponse.json({ ok: false }, { status: 401 })
  }
  if (!notification) return NextResponse.json({ ok: true, ignored: true })

  const deps = defaultProcessorDeps()
  try {
    const event = await recordNotification(deps.repo, notification, { body, query })
    if (!event.duplicate && deps.config.enabled) {
      // Processed after answering; a failure is retried by the daily job.
      void processEvent(deps, event.id).catch((error: unknown) => {
        console.error(`${TAG} Error procesando ${event.id}:`, error)
      })
    }
  } catch (error) {
    // Not stored: Mercado Pago retries a non-200 answer.
    console.error(`${TAG} No se pudo guardar la notificación ${notification.providerEventId}:`, error)
    return NextResponse.json({ ok: false }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
}
