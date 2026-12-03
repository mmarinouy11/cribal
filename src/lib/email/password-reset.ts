import { Resend } from 'resend'
import { getSiteUrl } from '@/lib/site-url'
import { getEmailFrom, getEmailReplyTo } from './sender'

let cachedResend: Resend | null = null

function getResend(): Resend {
  if (!cachedResend) {
    cachedResend = new Resend(process.env.RESEND_API_KEY)
  }
  return cachedResend
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

interface PasswordResetEmailData {
  to: string
  userName: string
  tempPassword: string
}

export async function sendPasswordResetEmail(data: PasswordResetEmailData): Promise<void> {
  const html = `<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8" /></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;">
  <div style="max-width:600px;margin:0 auto;padding:24px;">
    <div style="background:#0c1e3c;color:#ffffff;padding:24px;border-radius:8px 8px 0 0;">
      <h1 style="margin:0;font-size:22px;">Cribal</h1>
    </div>
    <div style="background:#ffffff;padding:24px;">
      <h2 style="margin:0 0 12px 0;font-size:18px;color:#0f172a;">Restablecimiento de contraseña</h2>
      <p style="margin:0 0 12px 0;font-size:14px;color:#334155;">Hola ${escapeHtml(data.userName)},</p>
      <p style="margin:0 0 12px 0;font-size:14px;color:#334155;">
        Un administrador restableció tu contraseña. Tu contraseña temporal es:
      </p>
      <p style="margin:0 0 16px 0;font-size:18px;font-weight:700;color:#0c1e3c;letter-spacing:1px;">
        ${escapeHtml(data.tempPassword)}
      </p>
      <p style="margin:0 0 16px 0;font-size:14px;color:#334155;">
        Ingresá con esta contraseña y cambiala cuanto antes.
      </p>
      <a href="${getSiteUrl()}/login" style="display:inline-block;font-size:14px;font-weight:600;color:#ffffff;background:#0c1e3c;padding:10px 18px;border-radius:6px;text-decoration:none;">Iniciar sesión</a>
    </div>
    <div style="background:#e2e8f0;padding:16px 24px;border-radius:0 0 8px 8px;text-align:center;">
      <p style="margin:0;font-size:12px;color:#64748b;">Cribal · Inteligencia de oportunidades</p>
    </div>
  </div>
</body>
</html>`

  const text = [
    `Hola ${data.userName},`,
    '',
    'Un administrador restableció tu contraseña. Tu contraseña temporal es:',
    data.tempPassword,
    '',
    'Ingresá con esta contraseña y cambiala cuanto antes.',
    `Iniciar sesión: ${getSiteUrl()}/login`,
    '',
    'Cribal · Inteligencia de oportunidades',
  ].join('\n')

  await getResend().emails.send({
    from: getEmailFrom(),
    to: data.to,
    subject: 'Cribal — Restablecimiento de contraseña',
    html,
    text,
    replyTo: getEmailReplyTo(),
  })

  console.log(`[CRIBAL][EMAIL] Email de reseteo de contraseña enviado a ${data.to}`)
}

interface PasswordResetLinkData {
  to: string
  userName: string
  /** The absolute, single-use reset URL (built with getSiteUrl()). */
  resetUrl: string
}

/** Plain-text version of the self-service reset-link email. */
export function buildResetLinkText(userName: string, resetUrl: string): string {
  return [
    `Hola ${userName},`,
    '',
    'Recibimos un pedido para restablecer la contraseña de tu cuenta. Abrí este enlace para elegir una nueva. Vence en 1 hora y se puede usar una sola vez.',
    resetUrl,
    '',
    'Si no pediste esto, podés ignorar este email: tu contraseña no cambia.',
    '',
    'Cribal · Inteligencia de oportunidades',
  ].join('\n')
}

/**
 * Self-service reset: email a single-use, time-limited link the user clicks to
 * choose a new password. Distinct from the admin flow above (which emails a
 * temporary password).
 */
export async function sendPasswordResetLinkEmail(data: PasswordResetLinkData): Promise<void> {
  const html = `<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8" /></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;">
  <div style="max-width:600px;margin:0 auto;padding:24px;">
    <div style="background:#0c1e3c;color:#ffffff;padding:24px;border-radius:8px 8px 0 0;">
      <h1 style="margin:0;font-size:22px;">Cribal</h1>
    </div>
    <div style="background:#ffffff;padding:24px;">
      <h2 style="margin:0 0 12px 0;font-size:18px;color:#0f172a;">Restablecé tu contraseña</h2>
      <p style="margin:0 0 12px 0;font-size:14px;color:#334155;">Hola ${escapeHtml(data.userName)},</p>
      <p style="margin:0 0 16px 0;font-size:14px;color:#334155;">
        Recibimos un pedido para restablecer la contraseña de tu cuenta. Hacé clic en el botón
        para elegir una nueva. El enlace vence en 1 hora y se puede usar una sola vez.
      </p>
      <a href="${escapeHtml(data.resetUrl)}" style="display:inline-block;font-size:14px;font-weight:600;color:#ffffff;background:#0c1e3c;padding:10px 18px;border-radius:6px;text-decoration:none;">Restablecer contraseña</a>
      <p style="margin:16px 0 0 0;font-size:13px;color:#64748b;">
        Si no pediste esto, podés ignorar este email: tu contraseña no cambia.
      </p>
    </div>
    <div style="background:#e2e8f0;padding:16px 24px;border-radius:0 0 8px 8px;text-align:center;">
      <p style="margin:0;font-size:12px;color:#64748b;">Cribal · Inteligencia de oportunidades</p>
    </div>
  </div>
</body>
</html>`

  await getResend().emails.send({
    from: getEmailFrom(),
    to: data.to,
    subject: 'Cribal — Restablecé tu contraseña',
    html,
    text: buildResetLinkText(data.userName, data.resetUrl),
    replyTo: getEmailReplyTo(),
  })

  console.log(`[CRIBAL][EMAIL] Enlace de reseteo enviado a ${data.to}`)
}
