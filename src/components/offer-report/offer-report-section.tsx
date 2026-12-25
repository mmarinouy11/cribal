'use client'

import { useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Card, CardBody } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Toast, type ToastType } from '@/components/ui/toast'
import { cn } from '@/lib/cn'
import { formatPrice } from '@/lib/market/format'
import { formatPct } from '@/lib/quote/quote'
import { fillQuoteFromReport, removeOfferReport } from '@/lib/actions/offer-reports'
import type { OfferReportData } from '@/lib/offer-report/load'
import { MAX_REPORT_BYTES, uploadProblem, type OfferReportUpload } from '@/lib/offer-report/upload'
import { currencyCode, excludedAtypicalText, reportCountsText, type ItemOfferSummary, type OfferLine } from '@/lib/offer-report/view'
import type { ActionResult } from '@/lib/authz/action-result'
import type { WinnerComparison } from '@/lib/award-followup/view'
import { OwnSupplierDialog } from './own-supplier-dialog'

// MKT3b, Propuesta tab: "Ofertas presentadas" — the SICE offers report the
// company uploaded (private to it): its position per item, the cheapest offer,
// the median, the gaps, and every offer of the item.

const SICE_LOGIN = 'https://www.comprasestatales.gub.uy/sice/login'

function price(value: number | null, currency: string | null): string {
  if (value === null) return '—'
  const code = currencyCode(currency)
  return code ? formatPrice(value, code) : value.toLocaleString('es-UY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

const pct = (value: number | null) => (value === null ? '—' : formatPct(value))

function Stat({
  label,
  value,
  detail,
  note,
  strong,
}: {
  label: string
  value: string
  detail?: string | null
  /** A second line, e.g. the atypical offers left out of "Más barato". */
  note?: string | null
  strong?: boolean
}) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-[#6b7280]">{label}</dt>
      <dd className={cn('mt-0.5 tabular-nums', strong ? 'text-base font-semibold text-[#0c1e3c]' : 'text-sm text-[#0c1e3c]')}>
        {value}
      </dd>
      {detail && <dd className="truncate text-xs text-[#64748b]" title={detail}>{detail}</dd>}
      {note && <dd className="mt-0.5 text-xs text-[#92400e]">{note}</dd>}
    </div>
  )
}

function OffersTable({ offers, atypical }: { offers: readonly OfferLine[]; atypical: readonly OfferLine[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-[#f0f9ff]">
          <tr className="text-left text-xs uppercase text-[#6b7280]">
            <th className="px-3 py-2">Puesto</th>
            <th className="px-3 py-2">Oferente</th>
            <th className="px-3 py-2">Variación</th>
            <th className="px-3 py-2 text-right">Precio unitario sin IVA</th>
            <th className="px-3 py-2">Cantidad</th>
            <th className="px-3 py-2">Observación</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#e0f2fe]">
          {offers.map((o, i) => (
            <tr key={`${o.supplierName}-${i}`} className={o.isOwn ? 'bg-[#ecfeff]' : undefined}>
              <td className="px-3 py-2 align-top tabular-nums text-[#6b7280]">{o.rankInItem ?? '—'}</td>
              <td className="px-3 py-2 align-top text-[#0c1e3c]">
                <span className={o.isOwn ? 'font-semibold' : undefined}>{o.supplierName}</span>
                {o.isOwn && (
                  <span className="ml-2 rounded-full bg-[#06b6d4] px-2 py-0.5 text-[10px] font-semibold uppercase text-white">
                    Tu empresa
                  </span>
                )}
                {atypical.includes(o) && (
                  <span
                    className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-[#92400e]"
                    title="Menos del 30 % o más del 300 % de la mediana del ítem"
                  >
                    Precio atípico
                  </span>
                )}
              </td>
              <td className="px-3 py-2 align-top text-[#475569]">{o.variation ?? '—'}</td>
              <td className="px-3 py-2 text-right align-top tabular-nums text-[#0c1e3c]">{price(o.unitPriceNoTax, o.currency)}</td>
              <td className="whitespace-nowrap px-3 py-2 align-top text-[#475569]">{o.quantity ?? '—'}</td>
              <td className="px-3 py-2 align-top text-[#475569]">{o.observation ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function ItemCard({
  item,
  ownChosen,
  winner,
}: {
  item: ItemOfferSummary
  ownChosen: boolean
  /** MKT3c: who won the item, when it is awarded to another supplier and the company offered on it. */
  winner: WinnerComparison | null
}) {
  const own = item.own
  const title = [`Ítem ${item.itemNumber}`, item.title, item.articleCode ? `cód. ${item.articleCode}` : null].filter(Boolean).join(' · ')
  const showWinner = own !== null && winner !== null
  return (
    <section className="rounded-lg border border-[#e0f2fe] p-4" aria-label={`Ítem ${item.itemNumber}`}>
      <h4 className="font-medium text-[#0c1e3c]">{title}</h4>
      <dl className={cn('mt-3 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3', showWinner ? 'lg:grid-cols-4' : 'lg:grid-cols-6')}>
        <Stat label="Tu puesto" value={item.ownPosition ?? '—'} strong />
        <Stat label="Tu precio" value={own ? price(own.unitPriceNoTax, own.currency) : '—'} strong />
        <Stat
          label="Más barato"
          value={item.cheapest ? price(item.cheapest.price, item.currency) : '—'}
          detail={item.cheapest?.supplierName}
          note={excludedAtypicalText(item)}
        />
        <Stat label="Mediana" value={item.median === null ? '—' : price(item.median, item.currency)} detail={`${item.comparable} ofertas`} />
        <Stat label="Vs. más barato" value={pct(item.ownVsCheapestPct)} />
        <Stat label="Vs. mediana" value={pct(item.ownVsMedianPct)} />
        {showWinner && (
          <>
            <Stat label="Precio ganador" value={price(winner.price, winner.currency)} detail={winner.supplierName} />
            <Stat label="Vs. ganador" value={pct(winner.vsWinnerPct)} />
          </>
        )}
      </dl>
      {!own && (
        <p className="mt-2 text-xs text-[#64748b]">
          {ownChosen ? 'Tu empresa no ofertó en este ítem.' : 'Elegí tu empresa en el reporte para ver tu puesto.'}
        </p>
      )}
      <details className="mt-3">
        <summary className="cursor-pointer text-sm text-[#0e7490] hover:underline">
          Ver las {item.offers.length} ofertas del ítem
        </summary>
        <div className="mt-2">
          <OffersTable offers={item.offers} atypical={item.atypical} />
        </div>
      </details>
    </section>
  )
}

type Dialog =
  | { kind: 'none' }
  | { kind: 'delete' }
  | { kind: 'fill' }
  | { kind: 'own'; suppliers: string[]; candidates: string[]; reason: 'none' | 'ambiguous' | 'change' }

export function OfferReportSection({
  opportunityId,
  tenderId,
  report,
  items,
  winners = {},
  fillableItems,
  readOnlyTooltip,
}: {
  opportunityId: string
  /** The call's ARCE id (for the SICE login link). */
  tenderId: string
  report: OfferReportData | null
  /** summarizeItems(report.lines), computed on the server. */
  items: ItemOfferSummary[]
  /** MKT3c: per item lost to another supplier, the winner and the gap (award-followup/view winnerComparisons). */
  winners?: Readonly<Record<number, WinnerComparison>>
  /** Items "Completar Mi cotización" would fill (own price, empty quote line). */
  fillableItems: number
  /** Tooltip of the disabled buttons; null when the company can write. */
  readOnlyTooltip: string | null
}) {
  const router = useRouter()
  const input = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const [pending, startTransition] = useTransition()
  const [dialog, setDialog] = useState<Dialog>({ kind: 'none' })
  const [warnings, setWarnings] = useState<string[]>([])
  const [toast, setToast] = useState<{ message: string; type: ToastType } | null>(null)
  const readOnly = readOnlyTooltip !== null
  const suppliers = report ? [...new Set(report.lines.map((l) => l.supplierName))] : []

  async function upload(file: File) {
    const problem = uploadProblem(file.name, file.size)
    if (problem) {
      setToast({ message: problem, type: 'error' })
      return
    }
    setUploading(true)
    try {
      const body = new FormData()
      body.append('file', file)
      const response = await fetch(`/api/opportunities/${opportunityId}/offer-report`, { method: 'POST', body })
      const result = (await response.json()) as ActionResult<OfferReportUpload>
      if (!result.ok) {
        setToast({ message: result.message, type: 'error' })
        return
      }
      const { own } = result.data
      setWarnings(result.data.warnings)
      setToast({ message: `Reporte cargado: ${reportCountsText(result.data.offersCount, result.data.itemsCount)}.`, type: 'success' })
      if (own.kind !== 'match') {
        setDialog({
          kind: 'own',
          suppliers: result.data.suppliers,
          candidates: own.kind === 'ambiguous' ? own.candidates : [],
          reason: own.kind,
        })
      }
      router.refresh()
    } catch {
      setToast({ message: 'No se pudo subir el archivo. Probá de nuevo.', type: 'error' })
    } finally {
      setUploading(false)
      if (input.current) input.current.value = ''
    }
  }

  function remove() {
    startTransition(async () => {
      const result = await removeOfferReport(opportunityId)
      setDialog({ kind: 'none' })
      if (!result.ok) return setToast({ message: result.message, type: 'error' })
      setWarnings([])
      setToast({ message: 'Eliminamos el reporte de ofertas.', type: 'success' })
      router.refresh()
    })
  }

  function fill() {
    startTransition(async () => {
      const result = await fillQuoteFromReport(opportunityId)
      setDialog({ kind: 'none' })
      if (!result.ok) return setToast({ message: result.message, type: 'error' })
      const n = result.data.filled
      setToast({
        message: n === 0 ? 'No había ítems vacíos para completar.' : `Completamos ${n} ${n === 1 ? 'ítem' : 'ítems'} de Mi cotización.`,
        type: 'success',
      })
      // A new key remounts Mi cotización with the saved prices.
      router.replace(`/oportunidades/${opportunityId}?tab=propuesta&cotizacion=${Date.now()}#mi-cotizacion`)
    })
  }

  // The read-only reason is on the wrapping <span>: a disabled button shows no title.
  const disabledProps = { disabled: readOnly || uploading || pending }
  const pick = () => input.current?.click()

  return (
    <Card>
      <CardBody>
        <input
          ref={input}
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void upload(file)
          }}
        />
        <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="font-semibold text-[#0c1e3c]">Ofertas presentadas</h3>
            {report && (
              <p className="mt-0.5 text-sm text-[#475569]">
                {reportCountsText(report.offersCount, report.itemsCount)}
                {report.uploadedBy ? ` · subido por ${report.uploadedBy}` : ''} el {report.uploadedOn}
              </p>
            )}
          </div>
          {report && (
            <div className="flex flex-wrap gap-2">
              <span title={readOnlyTooltip ?? undefined}>
                <Button variant="secondary" size="sm" onClick={pick} {...disabledProps}>
                  {uploading ? 'Subiendo…' : 'Reemplazar reporte'}
                </Button>
              </span>
              <span title={readOnlyTooltip ?? undefined}>
                <Button variant="secondary" size="sm" onClick={() => setDialog({ kind: 'delete' })} {...disabledProps}>
                  Eliminar
                </Button>
              </span>
            </div>
          )}
        </div>

        {!report ? (
          <div className="space-y-3">
            <p className="text-sm text-[#475569]">
              Ingresá a la compra en SICE con tu usuario, exportá la comparación de ofertas y subila acá. Solo la ve tu empresa.{' '}
              <a
                href={`${SICE_LOGIN}/${encodeURIComponent(tenderId)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#0e7490] hover:underline"
              >
                Ir a la compra en SICE →
              </a>
            </p>
            <span title={readOnlyTooltip ?? undefined} className="inline-block">
              <Button onClick={pick} {...disabledProps}>
                <i className="ti ti-file-upload mr-1" aria-hidden />
                {uploading ? 'Subiendo…' : 'Subir reporte de ofertas (SICE)'}
              </Button>
            </span>
            <p className="text-xs text-[#94a3b8]">Archivo .xlsx de hasta {MAX_REPORT_BYTES / 1024 / 1024} MB.</p>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-[#475569]">
              {report.ownSupplierName ? (
                <>
                  Tu empresa en el reporte: <span className="font-medium text-[#0c1e3c]">{report.ownSupplierName}</span>
                </>
              ) : (
                'Todavía no marcaste cuál es tu empresa en el reporte.'
              )}{' '}
              {!readOnly && (
                <button
                  type="button"
                  className="text-[#0e7490] hover:underline"
                  onClick={() => setDialog({ kind: 'own', suppliers, candidates: [], reason: 'change' })}
                >
                  {report.ownSupplierName ? 'Cambiar' : 'Elegir'}
                </button>
              )}
            </p>
            {fillableItems > 0 && (
              <div className="flex flex-wrap items-center gap-2 rounded-md bg-[#f0f9ff] px-3 py-2 text-sm text-[#0c1e3c]">
                <span>
                  {fillableItems === 1
                    ? 'Ofertaste en 1 ítem que no tiene precio en Mi cotización.'
                    : `Ofertaste en ${fillableItems} ítems que no tienen precio en Mi cotización.`}
                </span>
                <span title={readOnlyTooltip ?? undefined}>
                  <Button size="sm" onClick={() => setDialog({ kind: 'fill' })} {...disabledProps}>
                    Completar Mi cotización con tus precios del reporte
                  </Button>
                </span>
              </div>
            )}
            {items.map((item) => (
              <ItemCard
                key={item.itemNumber}
                item={item}
                ownChosen={report.ownSupplierName !== null}
                winner={winners[item.itemNumber] ?? null}
              />
            ))}
            <p className="text-xs text-[#94a3b8]">
              Precios unitarios sin IVA; el puesto se calcula dentro de cada moneda. Archivo: {report.fileName}. Solo lo ve tu empresa.
            </p>
          </div>
        )}

        {warnings.length > 0 && (
          <ul className="mt-3 space-y-1 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800" role="status">
            {warnings.map((w) => (
              <li key={w} className="flex items-start gap-1.5">
                <i className="ti ti-alert-triangle mt-0.5" aria-hidden />
                {w}
              </li>
            ))}
          </ul>
        )}

        <ConfirmDialog
          open={dialog.kind === 'delete'}
          title="¿Eliminar el reporte de ofertas?"
          confirmLabel="Eliminar"
          confirmVariant="danger"
          isPending={pending}
          onConfirm={remove}
          onCancel={() => setDialog({ kind: 'none' })}
        >
          Se borran las ofertas cargadas de este llamado. Tu cotización no cambia. Podés volver a subirlo cuando quieras.
        </ConfirmDialog>
        <ConfirmDialog
          open={dialog.kind === 'fill'}
          title="¿Completar Mi cotización?"
          confirmLabel="Completar"
          isPending={pending}
          onConfirm={fill}
          onCancel={() => setDialog({ kind: 'none' })}
        >
          Vamos a cargar tu precio unitario sin IVA, la moneda y el IVA del reporte en {fillableItems === 1 ? 'el ítem' : `los ${fillableItems} ítems`}{' '}
          sin precio. Los ítems que ya tienen precio no se tocan.
        </ConfirmDialog>
        <OwnSupplierDialog
          open={dialog.kind === 'own'}
          opportunityId={opportunityId}
          suppliers={dialog.kind === 'own' ? dialog.suppliers : suppliers}
          candidates={dialog.kind === 'own' ? dialog.candidates : []}
          reason={dialog.kind === 'own' ? dialog.reason : 'change'}
          current={report?.ownSupplierName ?? null}
          onClose={() => setDialog({ kind: 'none' })}
          onError={(message) => setToast({ message, type: 'error' })}
        />
        {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} duration={toast.type === 'error' ? 6000 : 3000} />}
      </CardBody>
    </Card>
  )
}
