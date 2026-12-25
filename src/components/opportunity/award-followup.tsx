import Link from 'next/link'
import { Card, CardBody } from '@/components/ui/card'
import { cn } from '@/lib/cn'
import { formatPrice } from '@/lib/market/format'
import type { ItemResult } from '@/lib/award-followup/award'
import type { ReportPrice } from '@/lib/offer-report/view'
import type { FollowUpOfferer, TenderFollowUpView } from '@/lib/award-followup/load'
import {
  awardStatusLabel,
  competitorLine,
  ITEM_RESULT_LABEL,
  offerResultHeadline,
  openingHeadline,
  type OfferResultTone,
} from '@/lib/award-followup/view'

// MKT3a screens: "Apertura" and "Resultado" in Detalle, "Resultado de tu
// oferta" at the top of Propuesta. Server components; data from
// lib/award-followup/load.ts.

function price(value: number | null, currency: string | null): string {
  return value === null || !currency ? '—' : formatPrice(value, currency)
}

function OffererRow({ offerer }: { offerer: FollowUpOfferer }) {
  return (
    <li
      className={cn(
        'flex flex-col gap-0.5 rounded-md px-3 py-2 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3',
        offerer.own ? 'bg-[#ecfeff] ring-1 ring-[#06b6d4]' : 'odd:bg-[#f8fafc]'
      )}
    >
      <div className="min-w-0">
        <span className="font-medium text-[#0c1e3c]">{offerer.name}</span>
        {offerer.own && (
          <span className="ml-2 rounded-full bg-[#06b6d4] px-2 py-0.5 text-[10px] font-semibold uppercase text-white">
            Tu empresa
          </span>
        )}
        <span className="ml-2 text-xs text-[#64748b]">RUT {offerer.rut}</span>
      </div>
      {!offerer.own && <span className="shrink-0 text-xs text-[#64748b]">{competitorLine(offerer.history)}</span>}
    </li>
  )
}

/** Detalle: who submitted offers (the opening record). Nothing without a record. */
export function AperturaCard({ view }: { view: TenderFollowUpView }) {
  if (view.offerers.length === 0) return null
  return (
    <Card>
      <CardBody>
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-semibold text-[#0c1e3c]">Apertura</h3>
          {view.actaUrl && (
            <a href={view.actaUrl} target="_blank" rel="noopener noreferrer" className="text-sm text-[#0e7490] hover:underline">
              Ver acta de apertura →
            </a>
          )}
        </div>
        <p className="mb-3 text-sm text-[#334155]">{openingHeadline(view.offerers.length, view.openedAt)}</p>
        <ul className="space-y-1 text-sm">
          {view.offerers.map((o) => (
            <OffererRow key={o.rut} offerer={o} />
          ))}
        </ul>
      </CardBody>
    </Card>
  )
}

/** Detalle: the adjudication — status, and each item's awardees with their unit price without VAT. */
export function ResultadoCard({ view }: { view: TenderFollowUpView }) {
  const label = awardStatusLabel(view.awardStatus)
  if (!label) return null
  const items = [...new Set(view.lines.map((l) => l.itemNumber))]
  return (
    <Card>
      <CardBody>
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-semibold text-[#0c1e3c]">Resultado</h3>
          {view.resolutionUrl && (
            <a href={view.resolutionUrl} target="_blank" rel="noopener noreferrer" className="text-sm text-[#0e7490] hover:underline">
              Ver resolución →
            </a>
          )}
        </div>
        <p className="mb-3 text-sm font-medium text-[#0c1e3c]">{label}</p>
        {items.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-[#f0f9ff]">
                <tr className="text-left text-xs uppercase text-[#6b7280]">
                  <th className="px-3 py-2">Ítem</th>
                  <th className="px-3 py-2">Adjudicatario</th>
                  <th className="px-3 py-2 text-right">Precio unitario sin IVA</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#e0f2fe]">
                {view.lines.map((l) => {
                  const own = view.companyRut !== null && l.supplierRut === view.companyRut
                  return (
                    <tr key={`${l.itemNumber}-${l.supplierName}`} className={own ? 'bg-[#ecfeff]' : undefined}>
                      <td className="px-3 py-2 align-top text-[#6b7280]">{l.itemNumber}</td>
                      <td className="px-3 py-2 text-[#0c1e3c]">
                        {l.supplierName}
                        {l.supplierRut && <span className="ml-2 text-xs text-[#64748b]">RUT {l.supplierRut}</span>}
                        {l.variation && <div className="text-xs text-[#94a3b8]">{l.variation}</div>}
                      </td>
                      <td className="px-3 py-2 text-right align-top tabular-nums text-[#0c1e3c]">
                        {price(l.unitPriceNoTax, l.currency)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </CardBody>
    </Card>
  )
}

const TONE_CLASS: Record<OfferResultTone, string> = {
  won: 'bg-[#d1fae5] text-[#065f46]',
  lost: 'bg-[#fee2e2] text-[#991b1b]',
  void: 'bg-[#f1f5f9] text-[#475569]',
  pending: 'bg-[#f0f9ff] text-[#0c1e3c]',
  unconfirmed: 'bg-amber-50 text-amber-800',
}

const RESULT_CLASS: Record<ItemResult['result'], string> = {
  GANADO: 'text-[#065f46]',
  PERDIDO: 'text-[#991b1b]',
  SIN_CONFIRMAR: 'text-amber-700',
  NO_ADJUDICADO: 'text-[#64748b]',
  NO_OFERTADO: 'text-[#64748b]',
  ADJUDICADO_A_OTRO: 'text-[#64748b]',
}

function gap(diff: number | null): string {
  if (diff === null) return '—'
  return `${diff > 0 ? '+' : ''}${diff.toLocaleString('es-UY', { maximumFractionDigits: 1 })} %`
}

/**
 * Propuesta: "Resultado de tu oferta" — the headline, then per item your
 * price, the awardee, the awarded price, the gap and the result. The result
 * column shows when some source says which items the company offered on (its
 * quote or its uploaded offers report): an item it did not offer on reads "No
 * ofertaste". Without any: only who it was awarded to, unqualified, and a hint
 * to load prices.
 */
export function OfferResultCard({
  view,
  quotedItems,
  openingPositions,
  reportPrices,
}: {
  view: TenderFollowUpView
  quotedItems: readonly number[]
  /** MKT3b: the company's position per item at the opening ("7.º de 9"), from its uploaded offers report. */
  openingPositions?: Readonly<Record<number, string>>
  /** MKT3c: the company's own unit prices per item from its uploaded offers report (no hint to load them then). */
  reportPrices?: Readonly<Record<number, ReportPrice>>
}) {
  const headline = offerResultHeadline({
    awardStatus: view.awardStatus,
    results: view.results,
    bidItems: view.bidItems,
    offerersCount: view.offerers.length,
    openedAt: view.openedAt,
  })
  const hasQuote = quotedItems.length > 0
  const hasReportPrices = Object.keys(reportPrices ?? {}).length > 0
  // The company's price: its quote, else its offer in the uploaded report (results already carry it).
  const hasOwnPrice = hasQuote || hasReportPrices
  const hasEvidence = view.bidItems !== null
  const rows = view.results.filter(
    (r) =>
      r.winners.length > 0 ||
      r.result === 'NO_OFERTADO' ||
      quotedItems.includes(r.itemNumber) ||
      view.bidItems?.includes(r.itemNumber) ||
      openingPositions?.[r.itemNumber] !== undefined
  )
  return (
    <Card>
      <CardBody>
        <h3 className="mb-3 font-semibold text-[#0c1e3c]">Resultado de tu oferta</h3>
        <p className={cn('mb-3 inline-block rounded-md px-3 py-1.5 text-sm font-semibold', TONE_CLASS[headline.tone])}>
          {headline.text}
        </p>
        {rows.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-[#f0f9ff]">
                <tr className="text-left text-xs uppercase text-[#6b7280]">
                  <th className="px-3 py-2">Ítem</th>
                  {hasOwnPrice && <th className="px-3 py-2 text-right">Tu precio</th>}
                  {openingPositions && <th className="px-3 py-2">Puesto en la apertura</th>}
                  <th className="px-3 py-2">Adjudicado a</th>
                  <th className="px-3 py-2 text-right">Precio adjudicado</th>
                  {hasOwnPrice && <th className="px-3 py-2 text-right">Diferencia</th>}
                  {hasEvidence && <th className="px-3 py-2">Resultado</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#e0f2fe]">
                {rows.map((r) => {
                  const winner = r.winners[0]
                  return (
                    <tr key={r.itemNumber}>
                      <td className="px-3 py-2 align-top text-[#6b7280]">{r.itemNumber}</td>
                      {hasOwnPrice && (
                        <td className="px-3 py-2 text-right align-top tabular-nums">{price(r.ownPrice, r.ownCurrency)}</td>
                      )}
                      {openingPositions && (
                        <td className="px-3 py-2 align-top tabular-nums text-[#0c1e3c]">{openingPositions[r.itemNumber] ?? '—'}</td>
                      )}
                      <td className="px-3 py-2 align-top text-[#0c1e3c]">
                        {r.winners.length === 0 ? '—' : r.winners.map((w) => w.name).join(' · ')}
                      </td>
                      <td className="px-3 py-2 text-right align-top tabular-nums">
                        {winner ? price(winner.unitPriceNoTax, winner.currency) : '—'}
                      </td>
                      {hasOwnPrice && <td className="px-3 py-2 text-right align-top tabular-nums">{gap(r.diffPct)}</td>}
                      {hasEvidence && (
                        <td className={cn('px-3 py-2 align-top font-medium', RESULT_CLASS[r.result])}>
                          {ITEM_RESULT_LABEL[r.result]}
                        </td>
                      )}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        {!hasQuote && !hasReportPrices && view.results.length > 0 && (
          <p className="mt-3 text-sm text-[#64748b]">
            Cargá tu precio en{' '}
            <Link href="#mi-cotizacion" className="text-[#0e7490] hover:underline">
              Mi cotización
            </Link>{' '}
            para comparar.
          </p>
        )}
      </CardBody>
    </Card>
  )
}
