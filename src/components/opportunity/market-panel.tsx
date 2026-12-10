'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Toast, type ToastType } from '@/components/ui/toast'
import { processAndAnalyzeMarket, triggerMarketAnalysis } from '@/lib/actions/market'
import type { MarketDocV2, MarketJobState } from '@/lib/market/analysis-doc'
import { marketLaunchLabel, READ_ONLY_TOOLTIP, type ReadOnlyReason } from '@/lib/market/launch'
import type { CompetitorProfile } from '@/lib/scraper/market-intelligence'
import { ItemMarketView } from './item-market-view'
import type { QuoteLineView } from '@/lib/quote/load'
import { LegacyMarketView, type MarketAnalysisView } from './legacy-market-view'

export type { MarketAnalysisView }

/** A per-item (v2) analysis as the page passes it. */
export interface ItemAnalysisView {
  doc: MarketDocV2
  state: MarketJobState
  competitors: CompetitorProfile[]
  summary: string | null
  analyzedAt: string
}

interface MarketPanelProps {
  opportunityId: string
  status: string
  /** A per-item analysis (MKT1), when the latest one is v2. */
  itemAnalysis: ItemAnalysisView | null
  /** An analysis made before MKT1 (v1), rendered as before. */
  analysis: MarketAnalysisView | null
  /** Why the caller cannot launch the analysis (null = can), see lib/market/launch.ts. */
  launchBlock: ReadOnlyReason | null
  /** "Mi cotización" lines (MKT2), shown read-only per item. */
  quotes?: QuoteLineView[]
}

const POLL_MS = 3000

/**
 * The launch button: enabled, or disabled with the read-only reason as tooltip
 * (on a wrapper, since disabled buttons do not show their own title).
 */
function LaunchButton({
  block,
  label,
  variant = 'primary',
  onClick,
}: {
  block: ReadOnlyReason | null
  label: string
  variant?: 'primary' | 'secondary'
  onClick: () => void
}) {
  if (block) {
    return (
      <span className="inline-block cursor-not-allowed" title={READ_ONLY_TOOLTIP[block]}>
        <Button variant={variant} disabled aria-disabled="true">
          {label}
        </Button>
      </span>
    )
  }
  return (
    <Button variant={variant} onClick={onClick}>
      {label}
    </Button>
  )
}

function Card({ children }: { children: React.ReactNode }) {
  return <div className="rounded-xl border border-[#e0f2fe] bg-white p-5 shadow-sm">{children}</div>
}

export function MarketPanel({
  opportunityId,
  status,
  itemAnalysis,
  analysis,
  launchBlock,
  quotes = [],
}: MarketPanelProps) {
  const router = useRouter()
  const [isStarting, setIsStarting] = useState(false)
  const [toast, setToast] = useState<{ message: string; type: ToastType } | null>(null)

  const running = itemAnalysis?.state === 'running'
  // The market analysis runs in any state; only access can block it.
  const canRun = launchBlock === null
  // "Procesar" (AI pliego processing) keeps its own rule: from NUEVA.
  const canProcess = canRun && status === 'NUEVA'
  const hasAnalysis = Boolean(itemAnalysis || analysis)

  // While the job runs, refresh the server data until it finishes.
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => router.refresh(), POLL_MS)
    return () => clearInterval(timer)
  }, [running, router])

  async function start(kind: 'run' | 'rerun' | 'process') {
    if (kind === 'rerun' && !window.confirm('¿Volver a analizar el mercado? Esta función consume créditos de API.')) return
    setIsStarting(true)
    try {
      const result =
        kind === 'process' ? await processAndAnalyzeMarket(opportunityId) : await triggerMarketAnalysis(opportunityId)
      if (!result.ok) setToast({ message: result.message, type: 'error' })
      router.refresh()
    } catch {
      setToast({ message: 'No se pudo iniciar el análisis de mercado', type: 'error' })
    } finally {
      setIsStarting(false)
    }
  }

  const toastNode = toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />

  if (running || isStarting) {
    const progress = itemAnalysis?.doc.progress
    return (
      <Card>
        <div className="flex items-center gap-3" role="status" aria-live="polite">
          <div className="h-5 w-5 animate-spin rounded-full border-2 border-[#06b6d4] border-t-transparent" />
          <span className="text-sm text-[#0c1e3c]">
            Analizando mercado…
            {progress && progress.total > 0 ? ` (${progress.done} de ${progress.total} adjudicaciones)` : ''}
          </span>
        </div>
        <p className="mt-2 text-xs text-[#6b7280]">Podés seguir usando Cribal; esta pestaña se actualiza sola.</p>
        {toastNode}
      </Card>
    )
  }

  if (itemAnalysis && (itemAnalysis.state === 'error' || itemAnalysis.state === 'interrupted')) {
    return (
      <Card>
        <p className="flex items-start gap-1.5 text-sm text-[#b91c1c]">
          <i className="ti ti-alert-circle mt-0.5 shrink-0" aria-hidden />
          {itemAnalysis.state === 'interrupted'
            ? 'El análisis de mercado se interrumpió antes de terminar.'
            : itemAnalysis.doc.error ?? 'No se pudo completar el análisis de mercado.'}
        </p>
        <div className="mt-3">
          <LaunchButton block={launchBlock} label="Reintentar" variant="secondary" onClick={() => start('run')} />
        </div>
        {toastNode}
      </Card>
    )
  }

  const rerun = (
    <div>
      <LaunchButton block={launchBlock} label={marketLaunchLabel(true)} variant="secondary" onClick={() => start('rerun')} />
    </div>
  )

  if (itemAnalysis) {
    return (
      <div className="space-y-6">
        <ItemMarketView
          items={itemAnalysis.doc.items}
          ownResult={itemAnalysis.doc.ownResult}
          competitors={itemAnalysis.competitors}
          summary={itemAnalysis.summary}
          analyzedAt={itemAnalysis.doc.finishedAt ?? itemAnalysis.analyzedAt}
          awardsAnalysed={itemAnalysis.doc.awardsAnalysed}
          quotes={quotes}
          opportunityId={opportunityId}
        />
        {rerun}
        {toastNode}
      </div>
    )
  }

  if (analysis) {
    // Older analyses (before the per-item view) stay visible in every status.
    return (
      <div className="space-y-6">
        <LegacyMarketView analysis={analysis} />
        {rerun}
        {toastNode}
      </div>
    )
  }

  return (
    <>
      <Card>
        <h2 className="flex items-center gap-1.5 font-semibold text-[#0c1e3c]">
          <i className="ti ti-chart-bar" aria-hidden />
          Análisis de mercado
        </h2>
        <p className="mt-2 text-sm text-[#6b7280]">
          Precios de adjudicaciones recientes de los mismos artículos, ítem por ítem, y quién las ganó.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <LaunchButton block={launchBlock} label={marketLaunchLabel(hasAnalysis)} onClick={() => start('run')} />
          {canProcess && (
            <Button variant="secondary" onClick={() => start('process')}>
              <i className="ti ti-player-play" aria-hidden />
              Procesar y analizar mercado
            </Button>
          )}
        </div>
        {canProcess && <p className="mt-2 text-xs text-[#6b7280]">«Procesar» pasa la oportunidad a Procesando.</p>}
        {canRun && (
          <p className="mt-3 flex items-center gap-1 text-xs text-[#d97706]">
            <i className="ti ti-alert-triangle" aria-hidden />
            Esta función consume créditos de API. Usala cuando hayas decidido postular.
          </p>
        )}
      </Card>
      {toastNode}
    </>
  )
}
