'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Toast, type ToastType } from '@/components/ui/toast'
import { useCanManage } from '@/components/company/read-only-context'
import { triggerMarketAnalysis } from '@/lib/actions/market'
import { formatWallDate } from '@/lib/dates'
import type {
  AdjudicationRecord,
  CompetitorProfile,
  PriceIntelligence,
} from '@/lib/scraper/market-intelligence'

export interface MarketAnalysisView {
  adjudications: AdjudicationRecord[]
  competitors: CompetitorProfile[]
  priceRange: PriceIntelligence
  summary: string | null
  analyzedAt: string
}

interface MarketPanelProps {
  opportunityId: string
  status: string
  analysis: MarketAnalysisView | null
}

const KNOWN_CURRENCIES = new Set(['UYU', 'USD', 'EUR'])

function formatMoney(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat('es-UY', {
      style: 'currency',
      currency: KNOWN_CURRENCIES.has(currency) ? currency : 'UYU',
      maximumFractionDigits: 0,
    }).format(amount)
  } catch {
    return `$${amount.toLocaleString('es-UY')}`
  }
}

function Card({ children }: { children: React.ReactNode }) {
  return <div className="rounded-xl border border-[#e0f2fe] bg-white p-5 shadow-sm">{children}</div>
}

export function MarketPanel({ opportunityId, status, analysis }: MarketPanelProps) {
  const router = useRouter()
  const [isAnalyzing, setIsAnalyzing] = useState(false)
  const [toast, setToast] = useState<{ message: string; type: ToastType } | null>(null)
  const canManage = useCanManage()

  const unlocked = status === 'PROCESANDO' || status === 'PENDIENTE_RESPUESTA'

  async function runAnalysis(isUpdate: boolean) {
    if (isUpdate && !window.confirm('¿Actualizar análisis? Esta función consume créditos de API.')) {
      return
    }
    setIsAnalyzing(true)
    try {
      const result = await triggerMarketAnalysis(opportunityId)
      if (result.success) {
        setToast({ message: 'Análisis de mercado completado', type: 'success' })
        router.refresh()
      } else {
        setToast({ message: result.error ?? 'No se pudo analizar el mercado', type: 'error' })
      }
    } catch {
      setToast({ message: 'No se pudo analizar el mercado', type: 'error' })
    } finally {
      setIsAnalyzing(false)
    }
  }

  if (!unlocked) {
    return (
      <Card>
        <p className="flex items-start gap-1.5 text-sm text-[#6b7280]">
          <i className="ti ti-lock mt-0.5 shrink-0" aria-hidden />
          <span>
            Análisis de mercado disponible para oportunidades en estado Procesando o Pendiente
            respuesta. Cambiá el estado para habilitar esta función.
          </span>
        </p>
      </Card>
    )
  }

  if (isAnalyzing) {
    return (
      <Card>
        <div className="flex items-center gap-3 py-6">
          <span className="h-5 w-5 animate-spin rounded-full border-2 border-[#0c1e3c] border-t-transparent" />
          <span className="text-sm text-[#0c1e3c]">
            Analizando mercado… esto puede tomar 30-60 segundos
          </span>
        </div>
      </Card>
    )
  }

  if (!analysis) {
    return (
      <>
        <Card>
          <h2 className="flex items-center gap-1.5 font-semibold text-[#0c1e3c]">
            <i className="ti ti-chart-bar" aria-hidden />
            Análisis de mercado
          </h2>
          <p className="mt-2 text-sm text-[#6b7280]">
            Buscá licitaciones históricas similares, identificá competidores y obtené
            referencias de precio para preparar tu oferta.
          </p>
          {canManage ? (
            <>
              <div className="mt-4">
                <Button onClick={() => runAnalysis(false)}>
                  <i className="ti ti-search" aria-hidden />
                  Analizar mercado
                </Button>
              </div>
              <p className="mt-3 flex items-center gap-1 text-xs text-[#d97706]">
                <i className="ti ti-alert-triangle" aria-hidden />
                Esta función consume créditos de API. Usala cuando hayas decidido postular.
              </p>
            </>
          ) : (
            <p className="mt-3 text-sm text-[#94a3b8]">Todavía no hay análisis de mercado.</p>
          )}
        </Card>
        {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
      </>
    )
  }

  const { adjudications, competitors, priceRange, summary } = analysis
  const buckets = priceRange?.buckets ?? []
  // Currency for competitor totals: the dominant price bucket's, else pesos.
  const currency = buckets[0]?.currency ?? 'UYU'

  return (
    <div className="space-y-6">
      {/* Adjudicaciones similares */}
      <Card>
        <h2 className="mb-3 font-semibold text-[#0c1e3c]">
          Adjudicaciones similares ({adjudications.length})
        </h2>
        {adjudications.length === 0 ? (
          <p className="text-sm text-[#6b7280]">No se encontraron adjudicaciones similares.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase text-[#6b7280]">
                  <th className="py-2 pr-4">Organismo</th>
                  <th className="py-2 pr-4">Objeto</th>
                  <th className="py-2 pr-4">Adjudicado a</th>
                  <th className="py-2 pr-4">Precio unit.</th>
                  <th className="py-2 pr-4">Unidad</th>
                  <th className="py-2 pr-4">Monto total</th>
                  <th className="py-2 pr-4">Fecha</th>
                  <th className="py-2">Link</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#e0f2fe]">
                {adjudications.map((adj, i) => (
                  <tr key={`${adj.tenderId}-${i}`}>
                    <td className="py-2 pr-4 text-[#6b7280]">{adj.organismo || '—'}</td>
                    <td className="py-2 pr-4 text-[#0c1e3c]">
                      {adj.objeto.length > 50 ? `${adj.objeto.slice(0, 50)}…` : adj.objeto}
                    </td>
                    <td className="py-2 pr-4 text-[#0c1e3c]">{adj.adjudicatedTo}</td>
                    <td className="py-2 pr-4 text-[#0c1e3c]">
                      {adj.unitPrice != null ? formatMoney(adj.unitPrice, adj.currency) : '—'}
                    </td>
                    <td className="py-2 pr-4 text-[#6b7280]">{adj.unit || '—'}</td>
                    <td className="py-2 pr-4 text-[#0c1e3c]">
                      {adj.amount !== null ? formatMoney(adj.amount, adj.currency) : '—'}
                    </td>
                    <td className="py-2 pr-4 text-[#6b7280]">
                      {adj.date ? formatWallDate(new Date(adj.date)) : '—'}
                    </td>
                    <td className="py-2">
                      <a
                        href={adj.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#0e7490] hover:underline"
                      >
                        Ver
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Mapa de competidores */}
      <Card>
        <h2 className="mb-3 font-semibold text-[#0c1e3c]">
          Mapa de competidores ({competitors.length})
        </h2>
        {competitors.length === 0 ? (
          <p className="text-sm text-[#6b7280]">No se identificaron competidores.</p>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {competitors.map((comp, i) => (
              <div key={`${comp.rut}-${i}`} className="rounded-lg border border-[#e0f2fe] p-4">
                <p className="font-semibold text-[#0c1e3c]">{comp.name}</p>
                <p className="mt-1 text-sm text-[#334155]">
                  Participaciones: {comp.timesParticipated} · Ganadas: {comp.timesWon} · Win
                  rate: {Math.round(comp.winRate * 100)}%
                </p>
                <p className="text-sm text-[#334155]">
                  Monto total ganado: {formatMoney(comp.totalAmountWon, currency)}
                </p>
                {comp.organisms.length > 0 && (
                  <p className="mt-1 text-xs text-[#6b7280]">
                    Organismos: {comp.organisms.join(', ')}
                  </p>
                )}
                {comp.lastSeen && (
                  <p className="text-xs text-[#9ca3af]">
                    Última aparición: {formatWallDate(new Date(comp.lastSeen))}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Inteligencia de precios */}
      <Card>
        <h2 className="mb-3 font-semibold text-[#0c1e3c]">Inteligencia de precios</h2>
        {buckets.length === 0 ? (
          <p className="text-sm text-[#6b7280]">Muestra insuficiente para estimar precios.</p>
        ) : (
          <div className="space-y-6">
            {buckets.map((bucket) => {
              // Position of the suggested range within this bucket's [min, max].
              const span = Math.max(1, bucket.max - bucket.min)
              const lowPct = Math.max(0, ((bucket.suggestedRange.low - bucket.min) / span) * 100)
              const highPct = Math.min(
                100,
                ((bucket.suggestedRange.high - bucket.min) / span) * 100
              )
              return (
                <div key={`${bucket.currency}-${bucket.unit}`}>
                  <p className="mb-2 text-sm font-medium text-[#0c1e3c]">
                    Por {bucket.unit}{' '}
                    <span className="font-normal text-[#6b7280]">
                      ({bucket.sampleSize} muestras · {bucket.currency})
                    </span>
                  </p>
                  <div className="relative mt-3 h-3 w-full rounded-full bg-[#e0f2fe]">
                    <div
                      className="absolute top-0 h-3 rounded-full bg-[#06b6d4]"
                      style={{ left: `${lowPct}%`, width: `${Math.max(4, highPct - lowPct)}%` }}
                    />
                  </div>
                  <div className="mt-2 flex justify-between text-xs text-[#6b7280]">
                    <span>{formatMoney(bucket.min, bucket.currency)}</span>
                    <span>{formatMoney(bucket.max, bucket.currency)}</span>
                  </div>
                  <p className="mt-2 text-sm font-semibold text-[#0c1e3c]">
                    Sugerido: {formatMoney(bucket.suggestedRange.low, bucket.currency)} –{' '}
                    {formatMoney(bucket.suggestedRange.high, bucket.currency)} {bucket.currency} /{' '}
                    {bucket.unit}
                  </p>
                </div>
              )
            })}
          </div>
        )}
      </Card>

      {/* Análisis IA */}
      {summary && (
        <div className="rounded-xl border border-blue-100 bg-blue-50 p-5">
          <h2 className="mb-2 font-semibold text-[#0c1e3c]">Análisis IA</h2>
          <div className="whitespace-pre-wrap text-sm text-[#0c1e3c]">{summary}</div>
        </div>
      )}

      {canManage && (
        <div>
          <Button variant="secondary" onClick={() => runAnalysis(true)}>
            Actualizar análisis
          </Button>
        </div>
      )}

      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </div>
  )
}
