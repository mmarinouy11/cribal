import 'dotenv/config'
import { diagnoseArce, healthReportText } from '../arce/health'

/**
 * Diagnose connectivity to ARCE from wherever this runs (e.g. Railway): for
 * the ARCE homepage and the family-2 RSS feed, DNS resolution, TCP connect and
 * HTTP response separately ("DNS falla" vs "TCP no conecta" vs "HTTP
 * responde"). 30s timeout per step. The 11:30 job runs the same diagnosis.
 *
 * Run with: npm run arce:health
 */
async function main(): Promise<void> {
  console.log('[ARCE-HEALTH] ===== Diagnóstico de conectividad con ARCE =====')
  const health = await diagnoseArce()
  for (const line of healthReportText(health)) console.log(`[ARCE-HEALTH] ${line}`)
  console.log(`[ARCE-HEALTH] Resultado: ${health.ok ? 'ARCE responde' : 'ARCE NO responde (el RSS no contestó)'}`)
}

main().catch((error) => {
  console.error('[ARCE-HEALTH] Falló:', error)
  process.exit(1)
})
