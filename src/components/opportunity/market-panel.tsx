'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Toast, type ToastType } from '@/components/ui/toast'
import { processAndAnalyzeMarket, triggerMarketAnalysis } from '@/lib/actions/market'
import { articleJobState, type MarketDocV2, type MarketJobState } from '@/lib/market/analysis-doc'
import { marketLaunchLabel, READ_ONLY_TOOLTIP, type ReadOnlyReason } from '@/lib/market/launch'
import type { CompetitorProfile } from '@/lib/scraper/market-intelligence'
import { ItemMarketView, OfferStatsLine } from './item-market-view'
import type { ItemOfferStats } from '@/lib/offer-report/view'
import type { QuoteLineView } from '@/lib/quote/load'
import { LegacyMarketView, type MarketAnalysisView } from './legacy-market-view'
import { marketPanelMode, marketProgressText, pendingSettled } from '@/lib/market/panel-mode'
import { cn } from '@/lib/cn'

export type { MarketAnalysisView }

/** A per-item (v2) analysis as the page passes it. */
export interface ItemAnalysisView {
  /** MarketAnalysis row id (to know when a started re-analysis reached the page). */
  id: string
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
  /** The last finished per-item analysis, while the latest one runs or failed. */
  previousAnalysis?: ItemAnalysisView | null
  /** An analysis made before MKT1 (v1), rendered as before. */
  analysis: MarketAnalysisView | null
  /** Why the caller cannot launch the analysis (null = can), see lib/market/launch.ts. */
  launchBlock: ReadOnlyReason | null
  /** "Mi cotización" lines (MKT2), shown read-only per item. */
  quotes?: QuoteLineView[]
  /** MKT3b: per item number, the offers of this call from the company's uploaded report (private to it). */
  offerStats?: Readonly<Record<number, ItemOfferStats>>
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
  previousAnalysis = null,
  analysis,
  launchBlock,
  quotes = [],
  offerStats,
}: MarketPanelProps) {
  const router = useRouter()
  // Optimistic "re-analysing" flag: set on click, cleared only once the page
  // shows the started analysis (or the action failed) — see lib/market/panel-mode.ts.
  const [pending, setPending] = useState(false)
  const [startedId, setStartedId] = useState<string | null>(null)
  const [toast, setToast] = useState<{ message: string; type: ToastType } | null>(null)

  const current = itemAnalysis ? { id: itemAnalysis.id, state: itemAnalysis.state } : null
  const mode = marketPanelMode(current, previousAnalysis !== null, pending)
  // An "Analizar este artículo" run also needs the refresh until it ends.
  const articleRunning = Object.values(itemAnalysis?.doc.articleJobs ?? {}).some(
    (job) => articleJobState(job, new Date()) === 'running'
  )
  const busy = mode.kind === 'progress' || (mode.kind === 'results' && mode.refreshing) || articleRunning
  // The market analysis runs in any state; only access can block it.
  const canRun = launchBlock === null
  // "Procesar" (AI pliego processing) keeps its own rule: from NUEVA.
  const canProcess = canRun && status === 'NUEVA'
  const hasAnalysis = Boolean(itemAnalysis || analysis)

  const currentId = itemAnalysis?.id ?? null
  const currentState = itemAnalysis?.state ?? null
  useEffect(() => {
    const latest = currentId && currentState ? { id: currentId, state: currentState } : null
    if (pending && pendingSettled(startedId, latest)) setPending(false)
  }, [pending, startedId, currentId, currentState])

  // While a job runs, refresh the server data until it finishes.
  useEffect(() => {
    if (!busy) return
    const timer = setInterval(() => router.refresh(), POLL_MS)
    return () => clearInterval(timer)
  }, [busy, router])

  async function start(kind: 'run' | 'rerun' | 'process') {
    if (kind === 'rerun' && !window.confirm('¿Volver a analizar el mercado? Esta función consume créditos de API.')) return
    setStartedId(null)
    setPending(true)
    try {
      const result =
        kind === 'process' ? await processAndAnalyzeMarket(opportunityId) : await triggerMarketAnalysis(opportunityId)
      if (!result.ok) {
        // Nothing started: the data on screen come back as they were.
        setPending(false)
        setToast({ message: result.message, type: 'error' })
        return
      }
      setStartedId(result.data.analysisId)
      router.refresh()
    } catch {
      setPending(false)
      setToast({ message: 'No se pudo iniciar el análisis de mercado', type: 'error' })
    }
  }

  // Without a per-item analysis on screen, the report's offers still show, on their own.
  const offerEntries = Object.entries(offerStats ?? {})
  const offersCard =
    offerEntries.length > 0 ? (
      <Card>
        <h3 className="font-semibold text-[#0c1e3c]">Ofertas de este llamado (según tu reporte)</h3>
        <p className="mt-0.5 text-xs text-[#6b7280]">
          Del reporte de SICE que subiste en Propuesta: precios unitarios sin IVA, aparte de las adjudicaciones. Solo lo ve tu
          empresa.
        </p>
        <ul className="mt-1">
          {offerEntries.map(([itemNumber, stats]) => (
            <li key={itemNumber}>
              <OfferStatsLine stats={stats} prefix={`Ítem ${itemNumber}`} />
            </li>
          ))}
        </ul>
      </Card>
    ) : null

  const toastNode = toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />
  const progress = itemAnalysis?.state === 'running' ? itemAnalysis.doc.progress : null
  const progressText = progress ? marketProgressText(progress) : ''

  if (mode.kind === 'progress') {
    return (
      <Card>
        <div className="flex items-center gap-3" role="status" aria-live="polite">
          <div className="h-5 w-5 animate-spin rounded-full border-2 border-[#06b6d4] border-t-transparent" />
          <span className="text-sm text-[#0c1e3c]">
            {progressText || 'Analizando mercado…'}
          </span>
        </div>
        <p className="mt-2 text-xs text-[#6b7280]">Podés seguir usando Cribal; esta pestaña se actualiza sola.</p>
        {toastNode}
      </Card>
    )
  }

  const failureText = (state: 'error' | 'interrupted') =>
    state === 'interrupted'
      ? 'El análisis de mercado se interrumpió antes de terminar.'
      : itemAnalysis?.doc.error ?? 'No se pudo completar el análisis de mercado.'

  if (mode.kind === 'failed') {
    return (
      <Card>
        <p className="flex items-start gap-1.5 text-sm text-[#b91c1c]">
          <i className="ti ti-alert-circle mt-0.5 shrink-0" aria-hidden />
          {failureText(mode.state)}
        </p>
        <div className="mt-3">
          <LaunchButton block={launchBlock} label="Reintentar" variant="secondary" onClick={() => start('run')} />
        </div>
        {toastNode}
      </Card>
    )
  }

  if (mode.kind === 'results') {
    const shown = mode.source === 'previous' ? previousAnalysis : itemAnalysis
    if (shown) {
      return (
        <div className="space-y-6">
          {mode.refreshing && (
            <div
              className="flex items-center gap-3 rounded-xl border border-[#bae6fd] bg-[#f0f9ff] px-4 py-3"
              role="status"
              aria-live="polite"
            >
              <div className="h-4 w-4 animate-spin rounded-full border-2 border-[#06b6d4] border-t-transparent" />
              <span className="text-sm text-[#0c1e3c]">
                Reanalizando el mercado… los datos se actualizan al terminar.
                {progressText && <span className="text-[#6b7280]"> {progressText}</span>}
              </span>
            </div>
          )}
          {mode.failure && (
            <p className="flex items-start gap-1.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-[#b91c1c]">
              <i className="ti ti-alert-circle mt-0.5 shrink-0" aria-hidden />
              {failureText(mode.failure)} Te mostramos el análisis anterior.
            </p>
          )}
          <div
            className={cn('transition-opacity', mode.refreshing && 'pointer-events-none select-none opacity-50')}
            aria-busy={mode.refreshing}
          >
            <ItemMarketView
              items={shown.doc.items}
              ownResult={shown.doc.ownResult}
              competitors={shown.competitors}
              summary={shown.summary}
              analyzedAt={shown.doc.finishedAt ?? shown.analyzedAt}
              awardsAnalysed={shown.doc.awardsAnalysed}
              quotes={quotes}
              offerStats={offerStats}
              opportunityId={opportunityId}
              coverageDoc={{
                codes: shown.doc.codes,
                awardsAvailable: shown.doc.awardsAvailable,
                articleJobs: shown.doc.articleJobs,
              }}
              launchBlock={launchBlock}
            />
          </div>
          <div>
            {mode.refreshing ? (
              <Button variant="secondary" disabled aria-disabled="true">
                Reanalizando…
              </Button>
            ) : (
              <LaunchButton
                block={launchBlock}
                label={mode.failure ? 'Reintentar' : marketLaunchLabel(true)}
                variant="secondary"
                onClick={() => start(mode.failure ? 'run' : 'rerun')}
              />
            )}
          </div>
          {toastNode}
        </div>
      )
    }
  }

  if (analysis) {
    // Older analyses (before the per-item view) stay visible in every status.
    return (
      <div className="space-y-6">
        {offersCard}
        <LegacyMarketView analysis={analysis} />
        <div>
          <LaunchButton block={launchBlock} label={marketLaunchLabel(true)} variant="secondary" onClick={() => start('rerun')} />
        </div>
        {toastNode}
      </div>
    )
  }

  return (
    <div className="space-y-6">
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
      {offersCard}
      {toastNode}
    </div>
  )
}
