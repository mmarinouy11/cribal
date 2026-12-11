import { formatWallDate } from '@/lib/dates'
import type {
  AdjudicationRecord,
  CompetitorProfile,
  PriceIntelligence,
} from '@/lib/scraper/market-intelligence'
import { AiMarkdown } from '@/components/ui/ai-markdown'
import { truncateAtWord } from '@/lib/format'

// Market analyses made before MKT1 (v1: one record per award, buckets per
// unit). Rendered as they were; new analyses use the per-item view.

export interface MarketAnalysisView {
  adjudications: AdjudicationRecord[]
  competitors: CompetitorProfile[]
  priceRange: PriceIntelligence
  summary: string | null
  analyzedAt: string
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

export function LegacyMarketView({ analysis }: { analysis: MarketAnalysisView }) {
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
                      {truncateAtWord(adj.objeto, 50)}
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

      {/* Análisis IA */}
      {summary && (
        <div className="rounded-xl border border-blue-100 bg-blue-50 p-5">
          <h2 className="mb-2 font-semibold text-[#0c1e3c]">Análisis IA</h2>
          <AiMarkdown>{summary}</AiMarkdown>
        </div>
      )}

    </div>
  )
}
