import type { NextRequest } from 'next/server'
import { prisma } from '@/lib/db/prisma'
import { getSiteUrl } from '@/lib/site-url'
import {
  removeEmailFromList,
  verifyUnsubscribeToken,
  type UnsubscribeTarget,
} from '@/lib/email/unsubscribe'

// Public one-click unsubscribe endpoint. The token is HMAC-signed (no DB token
// table). GET renders a human page; POST handles RFC 8058 one-click (mail
// clients POST to the List-Unsubscribe URL). For the newsletter we mark the
// lead unsubscribed; for the daily digest we remove only the clicking recipient
// from the company's notification list (mailbox providers expect the one-click
// POST to actually take effect, or users mark us as spam).

interface UnsubscribeResult {
  /** Company display name, for the digest confirmation page. */
  companyName?: string
}

/** Apply the effect of a verified token. Idempotent. */
async function applyUnsubscribe(target: UnsubscribeTarget): Promise<UnsubscribeResult> {
  if (target.t === 'newsletter') {
    await prisma.landingLead.updateMany({
      where: { kind: 'NICHOS_NEWSLETTER', email: target.email },
      data: { unsubscribedAt: new Date() },
    })
    return {}
  }

  // Digest(s): remove ONLY this recipient from each company's
  // notificationEmails; the other recipients keep getting them. Idempotent —
  // if the address is already gone, the list is unchanged and nothing is logged.
  const ids = target.t === 'digests' ? target.companyIds : [target.companyId]
  const names: string[] = []
  for (const id of ids) {
    const company = await prisma.companyConfig.findUnique({ where: { id } })
    if (!company) continue
    names.push(company.companyName)
    const next = removeEmailFromList(company.notificationEmails, target.email)
    if (next.length !== company.notificationEmails.length) {
      await prisma.companyConfig.update({
        where: { id: company.id },
        data: { notificationEmails: next },
      })
      console.log(`[CRIBAL][EMAIL] baja empresa=${company.companyName} email=${target.email}`)
    }
  }
  return names.length ? { companyName: names.join(', ') } : {}
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function tokenFromRequest(req: NextRequest): string {
  return req.nextUrl.searchParams.get('token') ?? ''
}

function htmlPage(title: string, bodyHtml: string, status = 200): Response {
  const html = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title} · Cribal</title>
</head>
<body style="margin:0;background:#0c1e3c;font-family:Arial,Helvetica,sans-serif;">
  <div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;">
    <div style="width:100%;max-width:480px;background:#ffffff;border-radius:12px;padding:32px;box-shadow:0 10px 40px rgba(0,0,0,0.3);">
      <div style="font-size:22px;font-weight:600;color:#0c1e3c;letter-spacing:-0.5px;">cribal</div>
      ${bodyHtml}
    </div>
  </div>
</body>
</html>`
  return new Response(html, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  })
}

export async function GET(req: NextRequest): Promise<Response> {
  const target = verifyUnsubscribeToken(tokenFromRequest(req))
  if (!target) {
    return htmlPage(
      'Enlace inválido',
      `<p style="font-size:14px;color:#334155;line-height:1.5;margin:16px 0 0;">Este enlace de baja no es válido o está incompleto. Si necesitás ayuda, escribinos y lo resolvemos.</p>
       <p style="margin:16px 0 0;"><a href="${getSiteUrl()}" style="font-size:14px;font-weight:600;color:#06b6d4;text-decoration:none;">Ir a cribal.uy →</a></p>`,
      400
    )
  }

  const result = await applyUnsubscribe(target)

  if (target.t === 'newsletter') {
    return htmlPage(
      'Te diste de baja',
      `<h1 style="font-size:18px;color:#0c1e3c;margin:16px 0 8px;">Listo, te diste de baja</h1>
       <p style="font-size:14px;color:#334155;line-height:1.5;margin:0;">No vas a recibir más el Boletín de Nichos. Si fue un error, podés volver a suscribirte cuando quieras.</p>
       <p style="margin:16px 0 0;"><a href="${getSiteUrl()}/boletin-de-nichos" style="font-size:14px;font-weight:600;color:#06b6d4;text-decoration:none;">Volver a suscribirme →</a></p>`
    )
  }

  // Digest: this recipient was removed from the company's notification list.
  const empresa = escapeHtml(result.companyName ?? 'tu empresa')
  const email = escapeHtml(target.email)
  return htmlPage(
    'Te diste de baja del resumen',
    `<h1 style="font-size:18px;color:#0c1e3c;margin:16px 0 8px;">Listo, te diste de baja</h1>
     <p style="font-size:14px;color:#334155;line-height:1.5;margin:0;">No vas a recibir más el resumen diario de ${empresa} en ${email}. Los demás destinatarios de tu empresa lo siguen recibiendo.</p>
     <p style="font-size:14px;color:#334155;line-height:1.5;margin:12px 0 0;">¿Fue un error? Podés volver a agregar tu email desde Configuración (necesitás iniciar sesión).</p>
     <p style="margin:16px 0 0;"><a href="${getSiteUrl()}/configuracion" style="font-size:14px;font-weight:600;color:#06b6d4;text-decoration:none;">Abrir Configuración →</a></p>`
  )
}

export async function POST(req: NextRequest): Promise<Response> {
  const target = verifyUnsubscribeToken(tokenFromRequest(req))
  if (!target) return new Response('invalid token', { status: 400 })
  await applyUnsubscribe(target)
  // One-click clients only need a 2xx; the body is not shown to the user.
  return new Response('OK', { status: 200, headers: { 'content-type': 'text/plain' } })
}
