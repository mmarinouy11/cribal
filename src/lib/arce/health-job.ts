import { adminMailSent, sendAdminMailOnce } from '@/lib/email/admin-alert'
import { montevideoDay } from '@/lib/email/send-log'
import { diagnoseArce, healthReportText, type ArceHealth } from './health'

// Before the criba (Mon–Fri): 11:30 the same diagnosis as `npm run arce:health`;
// when ARCE does not answer, an e-mail to ADMIN_ALERT_EMAIL, and a second check
// at 11:45 that e-mails again only if it still fails. Never throws.

/** "Cribal: ARCE no responde desde el servidor (IP de salida X)". Pure. */
export function arceDownSubject(h: Pick<ArceHealth, 'ip'>, retry: boolean): string {
  return `Cribal: ARCE no responde desde el servidor (IP de salida ${h.ip ?? 'desconocida'})${retry ? ' — sigue fallando a las 11:45' : ''}`
}

export async function runArceHealthCheck(attempt: 1 | 2, now: Date = new Date()): Promise<void> {
  try {
    const day = montevideoDay(now)
    const firstKey = `${day}:arce_health`
    // 11:45 only re-checks after an 11:30 failure.
    if (attempt === 2 && !(await adminMailSent(firstKey))) return
    const health = await diagnoseArce()
    console.log(`[CRIBAL][ARCE] Chequeo ${attempt === 1 ? '11:30' : '11:45'}: ${health.ok ? 'responde' : 'NO responde'} (IP de salida ${health.ip ?? '—'})`)
    if (health.ok) return
    await sendAdminMailOnce(attempt === 1 ? firstKey : `${day}:arce_health_retry`, arceDownSubject(health, attempt === 2), [
      attempt === 1
        ? 'El chequeo previo a la criba no pudo leer el RSS de ARCE. Se reintenta a las 11:45.'
        : 'El reintento de las 11:45 tampoco pudo leer el RSS de ARCE: la criba de las 12:00 probablemente falle.',
      '',
      ...healthReportText(health),
    ])
  } catch (error) {
    console.error(`[CRIBAL][ARCE] Error en el chequeo de ARCE: ${error instanceof Error ? error.message : String(error)}`)
  }
}
