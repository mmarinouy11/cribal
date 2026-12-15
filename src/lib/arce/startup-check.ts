import { sendAdminMailOnce, sixHourSlot } from '@/lib/email/admin-alert'
import { diagnoseArce, healthReportText, type ArceHealth } from './health'

// After every deploy / restart: about a minute after the server starts, the
// same diagnosis as `npm run arce:health` (DNS, TCP 443, HTTP of the RSS). The
// egress IP of each start is logged. If ARCE does not answer, one retry 3
// minutes later; if it still fails, an e-mail to ADMIN_ALERT_EMAIL. Railway
// gives each deploy an outbound IP and ARCE answers from some and not others,
// so the fix is to redeploy. Anti-spam like the other alerts: at most one per
// 6-hour window per IP — a new deploy with another IP always alerts. Never throws.

export const STARTUP_DELAY_MS = 60_000
export const STARTUP_RETRY_MS = 3 * 60_000

export interface StartupCheckDeps {
  diagnose: () => Promise<ArceHealth>
  /** Sends at most once per key; true when it was sent (or logged) now. */
  sendMailOnce: (key: string, subject: string, lines: readonly string[]) => Promise<boolean>
  wait: (ms: number) => Promise<void>
  log: (line: string) => void
  now: () => Date
}

export type StartupCheckOutcome = 'ok' | 'ok-on-retry' | 'alerted' | 'alert-already-sent' | 'error'

/** "Cribal: después del deploy, ARCE no responde (IP de salida X)". Pure. */
export function startupAlertSubject(ip: string | null): string {
  return `Cribal: después del deploy, ARCE no responde (IP de salida ${ip ?? 'desconocida'})`
}

/** The alert's dedupe key: the 6-hour window and the egress IP. Pure. */
export function startupAlertKey(now: Date, ip: string | null): string {
  return `${sixHourSlot(now)}:arce_startup:${ip ?? 'desconocida'}`
}

const status = (h: ArceHealth) => (h.ok ? 'responde' : 'NO responde')

export async function runStartupArceCheck(deps: StartupCheckDeps): Promise<StartupCheckOutcome> {
  try {
    await deps.wait(STARTUP_DELAY_MS)
    const first = await deps.diagnose()
    deps.log(`[CRIBAL][ARCE] Arranque: IP de salida ${first.ip ?? 'desconocida'} — ARCE ${status(first)}`)
    if (first.ok) return 'ok'

    deps.log('[CRIBAL][ARCE] Arranque: ARCE no responde, se reintenta en 3 minutos')
    await deps.wait(STARTUP_RETRY_MS)
    const second = await deps.diagnose()
    deps.log(`[CRIBAL][ARCE] Arranque (reintento): IP de salida ${second.ip ?? 'desconocida'} — ARCE ${status(second)}`)
    if (second.ok) return 'ok-on-retry'

    const sent = await deps.sendMailOnce(startupAlertKey(deps.now(), second.ip), startupAlertSubject(second.ip), [
      'Después del último deploy o reinicio, el servidor no puede leer el RSS de ARCE: falló al minuto del arranque y otra vez 3 minutos después.',
      'Hacé redeploy en Railway hasta que arce:health dé OK.',
      '',
      ...healthReportText(second),
    ])
    if (!sent) deps.log('[CRIBAL][ARCE] Arranque: aviso ya enviado en esta ventana de 6 h para esta IP — se omite')
    return sent ? 'alerted' : 'alert-already-sent'
  } catch (error) {
    deps.log(`[CRIBAL][ARCE] Error en el chequeo de arranque: ${error instanceof Error ? error.message : String(error)}`)
    return 'error'
  }
}

/** Schedule the check in the background (never keeps the process alive). */
export function scheduleStartupArceCheck(): void {
  const wait = (ms: number) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms)
      timer.unref?.()
    })
  void runStartupArceCheck({
    diagnose: diagnoseArce,
    sendMailOnce: sendAdminMailOnce,
    wait,
    log: (line) => console.log(line),
    now: () => new Date(),
  })
}
