import { characteristicsLabel, type MarketLine } from '@/lib/market/award-matching'
import { dateLabel, formatPrice, referenceLine } from '@/lib/market/format'
import type { ItemMarket } from '@/lib/market/analysis-doc'
import { formatItemQuantity } from '@/lib/scraper/arce-parser'
import type { CompetitorProfile } from '@/lib/scraper/market-intelligence'
import { cn } from '@/lib/cn'
import { priceBarModel } from '@/lib/market/price-bar'
import { PriceBar } from './price-bar'
import { ItemConditionsText } from './item-conditions'
import { matchSummaryText, matchTooltip } from '@/lib/market/match-text'
import { genericReferences, genericReferenceText, type GenericReference } from '@/lib/market/generic-reference'
import { AnalyzeArticleButton } from './analyze-article-button'
import { analysisSummaryLine, itemCoverageMessage, itemCoverageText } from '@/lib/market/coverage'
import { articleJobState, type MarketDocV2 } from '@/lib/market/analysis-doc'
import type { ReadOnlyReason } from '@/lib/market/launch'

type CoverageDoc = Partial<Pick<MarketDocV2, 'codes' | 'awardsAvailable' | 'articleJobs'>>
import Link from 'next/link'
import type { QuoteLineView } from '@/lib/quote/load'
import { offerStatsText, type ItemOfferStats } from '@/lib/offer-report/view'
import { formatPct, POSITION_LABEL, quoteReferenceOf, quoteVsReference, type QuoteComparison } from '@/lib/quote/quote'
import { AiMarkdown } from '@/components/ui/ai-markdown'

// Mercado tab, per tender item (MKT1). Prices are unit prices WITHOUT IVA, as
// ARCE publishes them ("Precio unitario sin impuestos"); the currency is always
// shown and never mixed.

const OUTLIER_TOOLTIP = 'Muy lejos de la mediana del resto; no se usa en la referencia.'

/**
 * How an award line matched the item's conditions: why it is not comparable
 * ("Potencia 1.000 W (según lo ofrecido) no cumple ≥ 1.200 W"), or "Cumple N
 * de M condiciones verificables · K según lo ofrecido" / "No informa las
 * condiciones del pliego"; the tooltip details each condition.
 */
function MatchNote({ line }: { line: MarketLine }) {
  const m = line.match
  if (!m) return null
  const title = matchTooltip(m)
  if (m.failures.length > 0) {
    return (
      <div className="mt-0.5 text-[#b45309]" title={title}>
        {m.failures.join(' · ')}
      </div>
    )
  }
  const text = matchSummaryText(m)
  if (!text) return null
  return (
    <div className="mt-0.5 cursor-help text-[#94a3b8]" title={title}>
      {text}
    </div>
  )
}

function LinesTable({
  lines,
  muted = false,
  outliers,
}: {
  lines: MarketLine[]
  muted?: boolean
  /** Indexes of atypical prices: shown greyed with an "Atípico" badge. */
  outliers?: ReadonlySet<number>
}) {
  return (
    <div className="overflow-x-auto">
      <table className={cn('w-full text-sm', muted && 'text-[#94a3b8]')}>
        <thead>
          <tr className="text-left text-[11px] uppercase tracking-[0.3px] text-[#6b7280]">
            <th className="py-2 pr-3 font-medium">Fecha</th>
            <th className="py-2 pr-3 font-medium">Precio unit. (sin IVA)</th>
            <th className="py-2 pr-3 font-medium">Características</th>
            <th className="py-2 pr-3 font-medium">Ofrecido</th>
            <th className="py-2 pr-3 font-medium">Cant.</th>
            <th className="py-2 pr-3 font-medium">Adjudicado a</th>
            <th className="py-2 pr-3 font-medium">Organismo</th>
            <th className="py-2 font-medium">
              <span className="sr-only">Enlace</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#e0f2fe]">
          {lines.map((line, i) => {
            const atypical = outliers?.has(i) ?? false
            return (
              <tr
                key={`${line.awardId}-${line.itemNumber}-${i}`}
                className={cn('align-top', atypical && 'text-[#94a3b8] [&_*]:!text-[#94a3b8]')}
              >
                <td className="whitespace-nowrap py-2 pr-3 text-[#6b7280]">{dateLabel(line.date)}</td>
                <td className={cn('whitespace-nowrap py-2 pr-3 font-semibold', muted ? '' : 'text-[#0c1e3c]')}>
                  {line.unitPriceNoTax !== null ? formatPrice(line.unitPriceNoTax, line.currency) : '—'}
                  {atypical && (
                    <span
                      className="ml-1.5 inline-flex rounded-full bg-[#f1f5f9] px-1.5 py-0.5 text-[10px] font-medium"
                      title={OUTLIER_TOOLTIP}
                    >
                      Atípico
                    </span>
                  )}
                  {line.unit && line.unit !== 'UNIDAD' && (
                    <span className="ml-1 text-xs font-normal text-[#6b7280]">/ {line.unit}</span>
                  )}
                </td>
                <td className="max-w-[200px] py-2 pr-3 text-xs text-[#475569]">
                  {characteristicsLabel(line.characteristics) || '—'}
                  <MatchNote line={line} />
                </td>
                <td className="max-w-[220px] py-2 pr-3 text-xs text-[#475569]">
                  {line.variation ? (
                    <span className="line-clamp-2" title={line.variation}>
                      {line.variation}
                    </span>
                  ) : (
                    '—'
                  )}
                </td>
                <td className="whitespace-nowrap py-2 pr-3 text-[#6b7280]">
                  {line.quantity !== null ? line.quantity.toLocaleString('es-UY') : '—'}
                </td>
                <td className="max-w-[200px] py-2 pr-3">
                  <span className={muted ? '' : 'text-[#0c1e3c]'}>{line.supplier.name || '—'}</span>
                  {line.mipyme && (
                    <span
                      className="ml-1.5 inline-flex rounded-full bg-[#ecfdf5] px-1.5 py-0.5 text-[10px] font-medium text-[#047857]"
                      title={`Régimen de preferencia: ${line.mipyme}`}
                    >
                      MIPYME
                    </span>
                  )}
                </td>
                <td
                  className="max-w-[160px] truncate py-2 pr-3 text-xs text-[#6b7280]"
                  title={line.organismo ?? undefined}
                >
                  {line.organismo ?? '—'}
                </td>
                <td className="py-2">
                  <a
                    href={line.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[#0e7490] hover:underline"
                  >
                    Ver
                  </a>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

const EXCLUSION_LABEL: Record<string, string> = {
  kind: 'leyes sociales / valor hora',
  no_price: 'sin precio unitario',
  unit: 'otra unidad',
  currency: 'otra moneda',
}

/** "Tu precio: $ X · −3,1 % vs mediana · dentro del rango habitual" (read-only; edited in Propuesta). */
function YourPriceLine({
  quote,
  comparison,
  opportunityId,
}: {
  quote: QuoteLineView | undefined
  comparison: QuoteComparison | null
  opportunityId: string
}) {
  const href = `/oportunidades/${opportunityId}?tab=propuesta`
  if (!quote || quote.unitPrice === null || !comparison) {
    return (
      <p className="mt-2 text-xs">
        <Link href={href} className="text-[#0e7490] hover:underline">
          Cotizar en Propuesta
        </Link>
      </p>
    )
  }
  const parts = [`Tu precio: ${formatPrice(quote.unitPrice, quote.currency)}`]
  if (comparison.comparable && comparison.pctVsMedian !== null && comparison.position) {
    parts.push(`${formatPct(comparison.pctVsMedian)} vs mediana`)
    parts.push(POSITION_LABEL[comparison.position].toLowerCase())
  } else if (comparison.reason === 'currency') {
    parts.push('Moneda distinta a la referencia')
  }
  return (
    <p className="mt-2 text-sm text-[#475569]">
      <span className="font-medium text-[#5b21b6]">{parts.join(' · ')}</span>{' '}
      <Link href={href} className="ml-1 text-xs text-[#0e7490] hover:underline">
        Editar en Propuesta
      </Link>
    </p>
  )
}

/**
 * MKT3b: the call's own offers, from the SICE report the company uploaded —
 * private to the company and kept apart from the adjudications (never part of
 * their reference or median).
 */
export function OfferStatsLine({ stats, prefix }: { stats: ItemOfferStats; prefix?: string }) {
  return (
    <p className="mt-2 flex items-start gap-1.5 rounded-md bg-[#f5f3ff] px-3 py-1.5 text-sm text-[#5b21b6]">
      <i className="ti ti-file-spreadsheet mt-0.5 shrink-0" aria-hidden />
      <span>
        {offerStatsText(stats, prefix)}
        {!prefix && <span className="text-xs text-[#7c3aed]"> · solo lo ve tu empresa</span>}
      </span>
    </p>
  )
}

function ItemBlock({
  market,
  quote,
  offers,
  opportunityId,
  coverageDoc,
  launchBlock,
  generic,
}: {
  market: ItemMarket
  quote?: QuoteLineView
  /** MKT3b: the offers of this call for the item, from the company's report. */
  offers?: ItemOfferStats
  opportunityId: string
  coverageDoc: CoverageDoc
  launchBlock: ReadOnlyReason | null
  /** Same comparable awards as other items, without the conditions that tell them apart. */
  generic?: GenericReference
}) {
  const { item } = market
  // Why there are no comparable prices, from the per-code coverage (v3 documents).
  const coverage = itemCoverageMessage(market, coverageDoc)
  const coverageText = itemCoverageText(coverage)
  const articleJob = item.articleCode ? coverageDoc.articleJobs?.[item.articleCode] : undefined
  const articleState = articleJobState(articleJob, new Date())
  const outlierSet = new Set(market.outliers ?? [])
  const price = quote?.unitPrice ?? null
  const comparison = quote ? quoteVsReference(price, quote.currency, quoteReferenceOf(market)) : null
  // The mark only for a price in the reference's currency (no exchange rate).
  const bar = priceBarModel(
    market.exact.filter((_, i) => !outlierSet.has(i)),
    market.reference,
    comparison?.comparable ? price : null
  )
  const qty = formatItemQuantity(item.quantity)
  const outlierCount = market.outliers?.length ?? 0
  const header = [
    `Ítem ${item.itemNumber}`,
    item.name,
    qty,
    outlierCount > 0 ? `${outlierCount} ${outlierCount === 1 ? 'atípico excluido' : 'atípicos excluidos'}` : '',
  ]
    .filter(Boolean)
    .join(' · ')
  const empty = market.exact.length === 0 && market.sameArticle.length === 0
  return (
    <section
      className="rounded-xl border border-[#e0f2fe] bg-white p-5 shadow-sm"
      aria-label={`Ítem ${item.itemNumber}`}
    >
      <h3 className="font-semibold text-[#0c1e3c]">{header}</h3>
      <ItemConditionsText characteristics={item.characteristics} className="mt-0.5 text-sm text-[#475569]" />
      {item.currency && item.currency !== 'UYU' && (
        <p className="mt-0.5 text-xs text-[#6b7280]">Moneda del ítem: {item.currency}</p>
      )}
      {offers && <OfferStatsLine stats={offers} />}

      {coverage.kind !== 'ok' && coverage.kind !== 'unknown' ? (
        <>
          <p className="mt-3 text-sm text-[#6b7280]">{coverageText}</p>
          {(coverage.kind === 'not-analysed' || coverage.kind === 'feed-error') && item.articleCode && (
            <AnalyzeArticleButton
              opportunityId={opportunityId}
              articleCode={item.articleCode}
              running={articleState === 'running'}
              failed={articleState === 'error' ? (articleJob?.error ?? 'No se pudo analizar este artículo.') : null}
              block={launchBlock}
            />
          )}
        </>
      ) : empty ? (
        <p className="mt-3 text-sm text-[#6b7280]">{coverageText}</p>
      ) : (
        <>
          <p className="mt-2 text-sm font-medium text-[#0e7490]">
            {market.reference
              ? referenceLine(market.reference)
              : 'Sin precios con las mismas características; mirá las de otras características abajo.'}
          </p>
          {generic && (
            <p className="mt-1 flex items-start gap-1.5 text-xs text-[#92400e]" role="note">
              <i className="ti ti-info-circle mt-0.5 shrink-0" aria-hidden />
              {genericReferenceText(generic)}
            </p>
          )}
          {bar && <PriceBar model={bar} />}
          <YourPriceLine quote={quote} comparison={comparison} opportunityId={opportunityId} />
          {market.exact.length > 0 && (
            <div className="mt-3">
              <LinesTable lines={market.exact} outliers={outlierSet} />
            </div>
          )}
        </>
      )}

      {market.sameArticle.length > 0 && (
        <details
          className="mt-4 rounded-lg border border-[#e0f2fe] bg-[#f8fafc] px-3 py-2"
          // Open when none of the analysed awards meets the item's conditions.
          open={coverage.kind === 'none-meet'}
        >
          <summary className="cursor-pointer text-sm font-medium text-[#0c1e3c]">
            Mismo artículo, otras características ({market.sameArticle.length})
          </summary>
          {market.sameArticleReference && (
            <p className="mt-2 text-xs text-[#475569]">{referenceLine(market.sameArticleReference)}</p>
          )}
          <div className="mt-2">
            <LinesTable lines={market.sameArticle} />
          </div>
        </details>
      )}

      {market.excluded.length > 0 && (
        <details className="mt-3 px-1">
          <summary className="cursor-pointer text-xs text-[#94a3b8]">
            Líneas no comparables ({market.excluded.length}):{' '}
            {[...new Set(market.excluded.map((e) => EXCLUSION_LABEL[e.reason]))].join(', ')}
          </summary>
          <div className="mt-2">
            <LinesTable lines={market.excluded.map((e) => e.line)} muted />
          </div>
        </details>
      )}
    </section>
  )
}

export function ItemMarketView({
  items,
  ownResult,
  competitors,
  summary,
  analyzedAt,
  awardsAnalysed,
  quotes = [],
  offerStats,
  opportunityId,
  coverageDoc = {},
  launchBlock = null,
}: {
  quotes?: QuoteLineView[]
  /** MKT3b: per item number, the offers of this call from the company's uploaded report. */
  offerStats?: Readonly<Record<number, ItemOfferStats>>
  opportunityId: string
  /** Per-code coverage and article jobs (v3 documents). */
  coverageDoc?: CoverageDoc
  launchBlock?: ReadOnlyReason | null
  items: ItemMarket[]
  ownResult: MarketLine[] | null
  competitors: CompetitorProfile[]
  summary: string | null
  analyzedAt: string
  awardsAnalysed: number
}) {
  // Items sharing the same awards without the conditions that tell them apart.
  const generic = genericReferences(items)
  return (
    <div className="space-y-5">
      <p className="text-xs text-[#6b7280]">
        {analysisSummaryLine({ ...coverageDoc, awardsAnalysed })} · {dateLabel(analyzedAt)} · precios unitarios sin IVA
      </p>

      {ownResult && ownResult.length > 0 && (
        <section className="rounded-xl border border-amber-200 bg-amber-50 p-5" aria-label="Resultado de este llamado">
          <h3 className="font-semibold text-[#92400e]">Resultado de este llamado</h3>
          <p className="mt-1 text-xs text-[#92400e]">Este llamado ya fue adjudicado; no se usa como referencia.</p>
          <div className="mt-3">
            <LinesTable lines={ownResult} />
          </div>
        </section>
      )}

      {items.length === 0 ? (
        <p className="rounded-xl border border-[#e0f2fe] bg-white p-5 text-sm text-[#6b7280]">
          Este llamado no tiene ítems con código de artículo, así que no podemos buscar adjudicaciones comparables.
        </p>
      ) : (
        items.map((market, i) => (
          <ItemBlock
            key={`${market.item.itemNumber}-${i}`}
            market={market}
            quote={quotes.find((q) => q.itemNumber === market.item.itemNumber)}
            offers={offerStats?.[market.item.itemNumber]}
            opportunityId={opportunityId}
            coverageDoc={coverageDoc}
            launchBlock={launchBlock}
            generic={generic.get(market.item.itemNumber)}
          />
        ))
      )}

      {competitors.length > 0 && (
        <section className="rounded-xl border border-[#e0f2fe] bg-white p-5 shadow-sm">
          <h3 className="mb-2 font-semibold text-[#0c1e3c]">Quién ganó estos artículos</h3>
          <ul className="divide-y divide-[#e0f2fe] text-sm">
            {competitors.slice(0, 10).map((c, i) => (
              <li key={`${c.rut}-${i}`} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                <span className="text-[#0c1e3c]">{c.name}</span>
                <span className="text-xs text-[#6b7280]">
                  ganó {c.timesWon} de {c.timesParticipated}
                  {c.lastSeen ? ` · última ${dateLabel(c.lastSeen)}` : ''}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {summary && (
        <section className="rounded-xl border border-blue-100 bg-blue-50 p-5">
          <h3 className="mb-2 font-semibold text-[#0c1e3c]">Análisis IA</h3>
          <AiMarkdown>{summary}</AiMarkdown>
        </section>
      )}
    </div>
  )
}
