import type { NextRequest } from 'next/server'
import { prisma } from '@/lib/db/prisma'
import { getSiteUrl } from '@/lib/site-url'
import { verifyUnsubscribeToken, type UnsubscribeTarget } from '@/lib/email/unsubscribe'

// Public one-click unsubscribe endpoint. The token is HMAC-signed (no DB token
// table). GET renders a human page; POST handles RFC 8058 one-click (mail
// clients POST to the List-Unsubscribe URL). For the newsletter we mark the
// lead unsubscribed; for the company digest we never silently disable emails —
// we explain how to change them in Configuración.

/** Apply the effect of a verified token. Idempotent. */
async function applyUnsubscribe(target: UnsubscribeTarget): Promise<void> {
  if (target.t === 'newsletter') {
    await prisma.landingLead.updateMany({
      where: { kind: 'NICHOS_NEWSLETTER', email: target.email },
      data: { unsubscribedAt: new Date() },
    })
  }
  // 'digest': no mutation — the page explains how to manage notifications.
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

  await applyUnsubscribe(target)

  if (target.t === 'newsletter') {
    return htmlPage(
      'Te diste de baja',
      `<h1 style="font-size:18px;color:#0c1e3c;margin:16px 0 8px;">Listo, te diste de baja</h1>
       <p style="font-size:14px;color:#334155;line-height:1.5;margin:0;">No vas a recibir más el Boletín de Nichos. Si fue un error, podés volver a suscribirte cuando quieras.</p>
       <p style="margin:16px 0 0;"><a href="${getSiteUrl()}/boletin-de-nichos" style="font-size:14px;font-weight:600;color:#06b6d4;text-decoration:none;">Volver a suscribirme →</a></p>`
    )
  }

  // Digest: do not disable company emails silently — point to Configuración.
  return htmlPage(
    'Gestionar notificaciones',
    `<h1 style="font-size:18px;color:#0c1e3c;margin:16px 0 8px;">Gestioná tus notificaciones</h1>
     <p style="font-size:14px;color:#334155;line-height:1.5;margin:0;">Los emails del resumen diario llegan a toda tu empresa, así que no los desactivamos desde este enlace. Entrá a Configuración en Cribal para cambiar la frecuencia, elegir "solo cuando hay algo relevante" o ajustar los destinatarios.</p>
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
