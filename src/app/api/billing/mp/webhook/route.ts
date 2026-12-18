import { NextResponse, type NextRequest } from 'next/server'
import { processEvent, recordNotification } from '@/lib/billing/processor'
import { defaultProcessorDeps } from '@/lib/billing/runtime'
import { handleMpWebhook } from '@/lib/billing/webhook'

// PAG1: Mercado Pago notifications (configure this URL in the Mercado Pago
// application: https://cribal.uy/api/billing/mp/webhook). Public endpoint,
// authorized by the HMAC signature (MP_WEBHOOK_SECRET). Answers 200 right away
// and processes after; with BILLING_ENABLED=false it still answers 200 (the
// notification is stored, not processed). PAG1.5: every request is logged
// with its result (billing/webhook.ts).

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const deps = defaultProcessorDeps()
  const result = await handleMpWebhook(
    {
      query: Object.fromEntries(req.nextUrl.searchParams.entries()),
      raw: await req.text(),
      signature: req.headers.get('x-signature'),
      requestId: req.headers.get('x-request-id'),
    },
    {
      secret: process.env.MP_WEBHOOK_SECRET ?? '',
      enabled: deps.config.enabled,
      record: (notification, payload) => recordNotification(deps.repo, notification, payload),
      process: (eventId) => processEvent(deps, eventId),
      log: (line) => (line.includes('resultado=firma inválida') || line.includes('resultado=error') ? console.warn(line) : console.log(line)),
    }
  )
  return NextResponse.json(result.body, { status: result.status })
}
