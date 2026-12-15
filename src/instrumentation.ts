// Next.js instrumentation hook — runs once when the server process starts.
// Lives in src/ because this project uses a src directory. Boots the in-process
// pipeline cron (Node runtime only) and the post-deploy ARCE check.
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    // Warn once at startup if the email sender is not configured in production.
    if (process.env.NODE_ENV === 'production' && !process.env.EMAIL_FROM?.trim()) {
      console.warn(
        '[CRIBAL] EMAIL_FROM no está definido en producción — los emails usarán el remitente por defecto "Cribal <notificaciones@cribal.uy>".'
      )
    }
    const { startPipelineCron } = await import('@/lib/pipeline-cron')
    startPipelineCron()
    // After each deploy / restart: is ARCE reachable from this egress IP? (production only)
    if (process.env.NODE_ENV === 'production') {
      const { scheduleStartupArceCheck } = await import('@/lib/arce/startup-check')
      scheduleStartupArceCheck()
    }
  }
}
