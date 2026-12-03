// Next.js instrumentation hook — runs once when the server process starts.
// Lives in src/ because this project uses a src directory. Boots the in-process
// pipeline cron (Node runtime only).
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
  }
}
