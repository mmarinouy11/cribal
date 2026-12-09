'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Toast, type ToastType } from '@/components/ui/toast'
import { useCanManage } from '@/components/company/read-only-context'
import { processAndAnalyzeMarket, triggerMarketAnalysis } from '@/lib/actions/market'
import type { MarketDocV2, MarketJobState } from '@/lib/market/analysis-doc'
import type { CompetitorProfile } from '@/lib/scraper/market-intelligence'
import { ItemMarketView } from './item-market-view'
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
}

const ANALYSABLE = new Set(['PROCESANDO', 'PENDIENTE_RESPUESTA'])
const POLL_MS = 3000

function Card({ children }: { children: React.ReactNode }) {
  return <div className="rounded-xl border border-[#e0f2fe] bg-white p-5 shadow-sm">{children}</div>
}

export function MarketPanel({ opportunityId, status, itemAnalysis, analysis }: MarketPanelProps) {
  const router = useRouter()
  const canManage = useCanManage()
  const [isStarting, setIsStarting] = useState(false)
  const [toast, setToast] = useState<{ message: string; type: ToastType } | null>(null)

  const running = itemAnalysis?.state === 'running'
  // Re-running is allowed only where it was before: Procesando / Pendiente respuesta.
  const canRun = canManage && ANALYSABLE.has(status)
  const canProcess = canManage && status === 'NUEVA'

  // While the job runs, refresh the server data until it finishes.
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => router.refresh(), POLL_MS)
    return () => clearInterval(timer)
  }, [running, router])

  async function start(kind: 'run' | 'rerun' | 'process') {
    if (kind === 'rerun' && !window.confirm('¿Actualizar análisis? Esta función consume créditos de API.')) return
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
        {(canRun || canProcess) && (
          <div className="mt-3">
            <Button variant="secondary" onClick={() => start(canProcess ? 'process' : 'run')}>
              Reintentar
            </Button>
          </div>
        )}
        {toastNode}
      </Card>
    )
  }

  const rerun = canRun && (
    <div>
      <Button variant="secondary" onClick={() => start('rerun')}>
        Actualizar análisis
      </Button>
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
        {canProcess ? (
          <div className="mt-4">
            <Button onClick={() => start('process')}>
              <i className="ti ti-player-play" aria-hidden />
              Procesar y analizar mercado
            </Button>
            <p className="mt-2 text-xs text-[#6b7280]">La oportunidad pasa a Procesando.</p>
          </div>
        ) : canRun ? (
          <div className="mt-4">
            <Button onClick={() => start('run')}>
              <i className="ti ti-search" aria-hidden />
              Analizar mercado
            </Button>
          </div>
        ) : (
          <p className="mt-3 text-sm text-[#94a3b8]">Todavía no hay análisis de mercado.</p>
        )}
        {(canProcess || canRun) && (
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
