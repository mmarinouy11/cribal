'use client'

import Link from 'next/link'
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { Card, CardBody, CardHeader } from '@/components/ui/card'
import { cn } from '@/lib/cn'
import { upsertQuoteLine } from '@/lib/actions/quotes'
import { ItemConditionsText } from '@/components/opportunity/item-conditions'
import { formatPrice } from '@/lib/market/format'
import { formatItemQuantity, type TenderItem } from '@/lib/scraper/arce-parser'
import { toDisplayCase } from '@/lib/text/display-case'
import type { QuoteLineView } from '@/lib/quote/load'
import type { Quoting } from '@/lib/tender-conditions/schema'
import { lineWithVat, quotingRulesText, validateQuoteAgainstConditions } from '@/lib/compliance/quote-validation'
import {
  IVA_LABEL,
  IVA_RATES,
  POSITION_LABEL,
  QUOTE_CURRENCIES,
  formatPct,
  itemQuantity,
  parseUyAmount,
  quoteTotals,
  quoteVsReference,
  defaultQuoteCurrency,
  type IvaRate,
  type QuoteReference,
} from '@/lib/quote/quote'

// "Mi cotización" (MKT2), top of the Propuesta tab: the company's unit price
// per tender item, saved automatically on leaving a field, compared with the
// market reference (read-only here; never auto-filled from it). Neutral colours:
// a price below the market is not "good" per se; amber only outside the range.

interface Draft {
  price: string
  currency: string
  ivaRate: number
  brand: string
  model: string
  note: string
}

type SaveState = { kind: 'idle' } | { kind: 'saving' } | { kind: 'saved' } | { kind: 'error'; message: string }

const SAVE_DELAY_MS = 300

function formatInput(value: number | null): string {
  return value === null ? '' : value.toLocaleString('es-UY', { minimumFractionDigits: 2, maximumFractionDigits: 4 })
}

function draftOf(line: QuoteLineView | undefined, item: TenderItem): Draft {
  return {
    price: formatInput(line?.unitPrice ?? null),
    // The currency the call publishes for the item ("Moneda: Dólares…") by default.
    currency: line?.currency ?? defaultQuoteCurrency(item),
    ivaRate: line?.ivaRate ?? 22,
    brand: line?.brand ?? '',
    model: line?.model ?? '',
    note: line?.note ?? '',
  }
}

const sameDraft = (a: Draft, b: Draft) =>
  parseUyAmount(a.price) === parseUyAmount(b.price) &&
  a.currency === b.currency &&
  a.ivaRate === b.ivaRate &&
  a.brand.trim() === b.brand.trim() &&
  a.model.trim() === b.model.trim() &&
  a.note.trim() === b.note.trim()

export interface QuoteSectionProps {
  opportunityId: string
  items: TenderItem[]
  lines: QuoteLineView[]
  /** Reference per item number; null when there is no market analysis yet. */
  references: Record<number, QuoteReference | null> | null
  /** Tooltip of the disabled inputs; null when the quote can be edited. */
  readOnlyTooltip: string | null
  /** How the pliego asks to quote (READY conditions); null when unknown. */
  quoting?: Quoting | null
  /** The extraction could not read how to quote: "sin datos del pliego". */
  quotingMissing?: boolean
}

export function QuoteSection({ opportunityId, items, lines, references, readOnlyTooltip, quoting = null, quotingMissing = false }: QuoteSectionProps) {
  const initial = useMemo(() => new Map(lines.map((l) => [l.itemNumber, l])), [lines])
  const [drafts, setDrafts] = useState<Record<number, Draft>>(() =>
    Object.fromEntries(items.map((i) => [i.itemNumber, draftOf(initial.get(i.itemNumber), i)]))
  )
  const saved = useRef<Record<number, Draft>>({ ...drafts })
  const [states, setStates] = useState<Record<number, SaveState>>({})
  const [open, setOpen] = useState<Record<number, boolean>>(() =>
    Object.fromEntries(lines.filter((l) => l.brand || l.model || l.note).map((l) => [l.itemNumber, true]))
  )
  const timers = useRef<Record<number, ReturnType<typeof setTimeout>>>({})
  const queue = useRef<Record<number, Promise<void>>>({})
  const readOnly = readOnlyTooltip !== null

  const setDraft = (n: number, patch: Partial<Draft>) => setDrafts((d) => ({ ...d, [n]: { ...d[n], ...patch } }))

  function save(itemNumber: number, draft: Draft) {
    clearTimeout(timers.current[itemNumber])
    timers.current[itemNumber] = setTimeout(() => {
      if (sameDraft(draft, saved.current[itemNumber])) return
      if (draft.price.trim() && parseUyAmount(draft.price) === null) {
        setStates((s) => ({
          ...s,
          [itemNumber]: {
            kind: 'error',
            message: 'Precio inválido: escribí un número mayor que cero, por ejemplo 19.605,90.',
          },
        }))
        return
      }
      setStates((s) => ({ ...s, [itemNumber]: { kind: 'saving' } }))
      // One save at a time per item, in order.
      const previous = queue.current[itemNumber] ?? Promise.resolve()
      queue.current[itemNumber] = previous.then(async () => {
        try {
          const result = await upsertQuoteLine(opportunityId, {
            itemNumber,
            unitPrice: draft.price,
            currency: draft.currency,
            ivaRate: draft.ivaRate,
            brand: draft.brand,
            model: draft.model,
            note: draft.note,
          })
          if (!result.ok) {
            setStates((s) => ({ ...s, [itemNumber]: { kind: 'error', message: result.message } }))
            return
          }
          saved.current[itemNumber] = draft
          // Show the price as stored ("19605.9" → "19.605,90") unless edited meanwhile.
          setDrafts((d) =>
            d[itemNumber].price === draft.price
              ? { ...d, [itemNumber]: { ...d[itemNumber], price: formatInput(result.data?.unitPrice ?? null) } }
              : d
          )
          setStates((s) => ({ ...s, [itemNumber]: { kind: 'saved' } }))
        } catch {
          setStates((s) => ({
            ...s,
            [itemNumber]: { kind: 'error', message: 'No se pudo guardar. Revisá tu conexión y probá de nuevo.' },
          }))
        }
      })
    }, SAVE_DELAY_MS)
  }

  const values = items.map((item) => {
    const d = drafts[item.itemNumber]
    return { itemNumber: item.itemNumber, unitPrice: parseUyAmount(d.price), currency: d.currency, ivaRate: d.ivaRate }
  })
  const refMap = useMemo(() => new Map(Object.entries(references ?? {}).map(([k, v]) => [Number(k), v])), [references])
  const totals = quoteTotals(values, items, refMap)
  // Checked live against the pliego (trusted values only).
  const validation = validateQuoteAgainstConditions(quoting, values, items, { quotingMissing })
  const vatIncluded = validation.vatIncluded
  const visibleIssues = validation.issues.filter((i) => i.level !== 'info')
  const anySaving = Object.values(states).some((s) => s.kind === 'saving')
  const anySaved = Object.values(states).some((s) => s.kind === 'saved')
  const errors = Object.values(states).filter((s): s is { kind: 'error'; message: string } => s.kind === 'error')

  if (items.length === 0) {
    return (
      <Card>
        <CardHeader>
          <h2 className="font-semibold text-[#0c1e3c]">Mi cotización</h2>
        </CardHeader>
        <CardBody>
          <p className="text-sm text-[#6b7280]">
            Este llamado no tiene ítems publicados; no se puede cotizar por ítem.
          </p>
        </CardBody>
      </Card>
    )
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold text-[#0c1e3c]">Mi cotización</h2>
          <span className="text-xs text-[#6b7280]" aria-live="polite">
            {anySaving ? 'Guardando…' : anySaved ? 'Guardado' : ''}
          </span>
        </div>
      </CardHeader>
      <CardBody className="space-y-4">
        <QuoteSummary totals={totals} />
        {(() => {
          // The pliego's forma de cotizar, checked live below (errors also on each line).
          const rules = quotingRulesText(quoting)
          return rules ? (
            <p className="text-sm text-[#475569]">
              <span className="font-medium text-[#0c1e3c]">Según el pliego:</span> {rules}.{' '}
              <Link href={`/oportunidades/${opportunityId}?tab=detalle#forma-de-cotizar`} className="text-xs text-[#0e7490] underline">
                Ver forma de cotizar
              </Link>
            </p>
          ) : null
        })()}
        {vatIncluded && (
          <p className="rounded-lg border border-[#bae6fd] bg-[#f0f9ff] px-3 py-2 text-sm text-[#075985]">
            El pliego pide precios con IVA incluido. Cargá el precio sin IVA como siempre: calculamos el precio y el total con
            IVA, y el Word los muestra así.
          </p>
        )}
        {visibleIssues.length > 0 && (
          <ul role="alert" className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm">
            {visibleIssues.map((issue, i) => (
              <li key={i} className={issue.level === 'error' ? 'text-[#991b1b]' : 'text-amber-800'}>
                {issue.message}
              </li>
            ))}
          </ul>
        )}
        {references === null && (
          <p className="text-sm text-[#6b7280]">
            Todavía no hay análisis de mercado para comparar.{' '}
            <Link href={`/oportunidades/${opportunityId}?tab=mercado`} className="font-medium text-[#0e7490] underline">
              Analizar mercado
            </Link>
          </p>
        )}
        {errors.length > 0 && (
          <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-[#991b1b]">
            {errors[0].message}
          </p>
        )}

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead className="border-b border-[#e0f2fe] bg-[#f8fafc]">
              <tr>
                {[
                  ['Ítem', ''],
                  ['Descripción', ''],
                  ['Cant.', 'text-right'],
                  ['Precio unit. sin IVA', 'min-w-[120px]'],
                  ['Moneda', ''],
                  ['IVA', ''],
                  ['Subtotal sin IVA', 'text-right'],
                  ...(vatIncluded
                    ? [
                        ['Precio unit. con IVA', 'text-right'],
                        ['Total con IVA', 'text-right'],
                      ]
                    : []),
                  ['Referencia', ''],
                  ['Diferencia', ''],
                ].map(([label, align]) => (
                  <th
                    key={label}
                    className={cn(
                      'px-2 py-2.5 text-left align-bottom text-[11px] font-medium uppercase leading-tight tracking-[0.6px] text-[#94a3b8]',
                      align
                    )}
                  >
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#e0f2fe]">
              {items.map((item) => {
                const n = item.itemNumber
                const d = drafts[n]
                const price = parseUyAmount(d.price)
                const ref = references ? (references[n] ?? null) : null
                const cmp = quoteVsReference(price, d.currency, ref)
                const state = states[n]
                const disabledProps = { disabled: readOnly, title: readOnlyTooltip ?? undefined }
                const commit = (patch: Partial<Draft>) => {
                  const next = { ...d, ...patch }
                  setDraft(n, patch)
                  save(n, next)
                }
                return (
                  <QuoteRows
                    key={n}
                    columns={vatIncluded ? 10 : 8}
                    open={Boolean(open[n])}
                    main={
                      <>
                        <td className="whitespace-nowrap px-2 py-2 align-top text-[#6b7280]">{n}</td>
                        <td className="min-w-[170px] px-2 py-2 align-top">
                          <div className="text-[#0c1e3c]">{toDisplayCase(item.name)}</div>
                          <ItemConditionsText characteristics={item.characteristics} />
                          <button
                            type="button"
                            onClick={() => setOpen((o) => ({ ...o, [n]: !o[n] }))}
                            className="mt-1 text-left text-xs text-[#0e7490] hover:underline"
                            aria-expanded={Boolean(open[n])}
                          >
                            {open[n] ? 'Ocultar marca, modelo y nota' : 'Marca, modelo y nota'}
                          </button>
                        </td>
                        <td className="whitespace-nowrap px-2 py-2 text-right align-top">
                          {formatItemQuantity(item.quantity) ?? '—'}
                        </td>
                        <td className="px-2 py-2 align-top">
                          <input
                            inputMode="decimal"
                            aria-label={`Tu precio unitario sin IVA del ítem ${n}`}
                            value={d.price}
                            placeholder="0,00"
                            onChange={(e) => setDraft(n, { price: e.target.value })}
                            onBlur={() => save(n, d)}
                            className={cn(
                              'w-28 rounded-md border bg-white px-2 py-1 text-right tabular-nums outline-none focus:border-[#06b6d4] focus:ring-1 focus:ring-[#06b6d4] disabled:bg-[#f8fafc] disabled:text-[#94a3b8]',
                              state?.kind === 'error' ? 'border-red-300' : 'border-[#e0f2fe]'
                            )}
                            {...disabledProps}
                          />
                          {state?.kind === 'saving' && (
                            <div className="mt-0.5 text-[11px] text-[#94a3b8]">Guardando…</div>
                          )}
                          {state?.kind === 'error' && (
                            <div className="mt-0.5 text-[11px] text-[#991b1b]">No se guardó</div>
                          )}
                        </td>
                        <td className="px-2 py-2 align-top">
                          <select
                            aria-label={`Moneda del ítem ${n}`}
                            value={d.currency}
                            onChange={(e) => commit({ currency: e.target.value })}
                            className="rounded-md border border-[#e0f2fe] bg-white px-1.5 py-1 disabled:bg-[#f8fafc] disabled:text-[#94a3b8]"
                            {...disabledProps}
                          >
                            {QUOTE_CURRENCIES.map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                          </select>
                          {validation.lineErrors[n] && (
                            <div className="mt-0.5 max-w-[140px] text-[11px] text-[#991b1b]">{validation.lineErrors[n]}</div>
                          )}
                        </td>
                        <td className="px-2 py-2 align-top">
                          <select
                            aria-label={`IVA del ítem ${n}`}
                            value={d.ivaRate}
                            onChange={(e) => commit({ ivaRate: Number(e.target.value) })}
                            className="rounded-md border border-[#e0f2fe] bg-white px-1.5 py-1 disabled:bg-[#f8fafc] disabled:text-[#94a3b8]"
                            {...disabledProps}
                          >
                            {IVA_RATES.map((r) => (
                              <option key={r} value={r}>
                                {IVA_LABEL[r as IvaRate]}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="whitespace-nowrap px-2 py-2 text-right align-top tabular-nums">
                          {(() => {
                            const qty = itemQuantity(item)
                            return price !== null && qty !== null ? <Money value={price * qty} currency={d.currency} /> : '—'
                          })()}
                        </td>
                        {vatIncluded &&
                          (() => {
                            const v = lineWithVat({ unitPrice: price, ivaRate: d.ivaRate }, item)
                            return (
                              <>
                                <td className="whitespace-nowrap px-2 py-2 text-right align-top tabular-nums">
                                  {v.unitWithVat !== null ? <Money value={v.unitWithVat} currency={d.currency} /> : '—'}
                                </td>
                                <td className="whitespace-nowrap px-2 py-2 text-right align-top tabular-nums">
                                  {v.totalWithVat !== null ? <Money value={v.totalWithVat} currency={d.currency} /> : '—'}
                                </td>
                              </>
                            )
                          })()}
                        <td className="min-w-[150px] px-2 py-2 align-top text-xs text-[#475569]">
                          {references === null ? (
                            <span className="text-[#94a3b8]">Sin análisis de mercado</span>
                          ) : ref ? (
                            <>
                              <div>
                                Mediana <Money value={ref.median} currency={ref.currency} />
                              </div>
                              <div className="text-[#94a3b8]">
                                {ref.usualRange ? 'Rango habitual' : 'Rango'}{' '}
                                <Money value={ref.low} currency={ref.currency} /> –{' '}
                                <Money value={ref.high} currency={ref.currency} />
                              </div>
                            </>
                          ) : (
                            <span className="text-[#94a3b8]">Sin referencia</span>
                          )}
                        </td>
                        <td className="min-w-[140px] px-2 py-2 align-top text-xs">
                          <Difference cmp={cmp} hasAnalysis={references !== null} />
                        </td>
                      </>
                    }
                    details={
                      <div className="grid gap-2 sm:grid-cols-[1fr_1fr_2fr]">
                        <SmallInput
                          label="Marca"
                          value={d.brand}
                          onChange={(v) => setDraft(n, { brand: v })}
                          onBlur={() => save(n, d)}
                          {...disabledProps}
                        />
                        <SmallInput
                          label="Modelo"
                          value={d.model}
                          onChange={(v) => setDraft(n, { model: v })}
                          onBlur={() => save(n, d)}
                          {...disabledProps}
                        />
                        <SmallInput
                          label="Nota interna (no sale en el documento)"
                          value={d.note}
                          onChange={(v) => setDraft(n, { note: v })}
                          onBlur={() => save(n, d)}
                          {...disabledProps}
                        />
                      </div>
                    }
                  />
                )
              })}
            </tbody>
          </table>
        </div>
      </CardBody>
    </Card>
  )
}

function QuoteRows({ main, details, open, columns }: { main: ReactNode; details: ReactNode; open: boolean; columns: number }) {
  return (
    <>
      <tr>{main}</tr>
      {open && (
        <tr className="bg-[#f8fafc]">
          <td />
          <td colSpan={columns} className="px-3 py-2">
            {details}
          </td>
        </tr>
      )}
    </>
  )
}

function SmallInput({
  label,
  value,
  onChange,
  onBlur,
  disabled,
  title,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  onBlur: () => void
  disabled: boolean
  title: string | undefined
}) {
  return (
    <label className="block text-[11px] text-[#6b7280]">
      {label}
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        disabled={disabled}
        title={title}
        className="mt-0.5 w-full rounded-md border border-[#e0f2fe] bg-white px-2 py-1 text-sm text-[#0c1e3c] outline-none focus:border-[#06b6d4] disabled:bg-[#f8fafc] disabled:text-[#94a3b8]"
      />
    </label>
  )
}

/** An amount ("$ 19.605,90"): never split between the symbol and the number. */
function Money({ value, currency }: { value: number; currency: string }) {
  return <span className="whitespace-nowrap tabular-nums">{formatPrice(value, currency)}</span>
}

function Difference({ cmp, hasAnalysis }: { cmp: ReturnType<typeof quoteVsReference>; hasAnalysis: boolean }) {
  if (cmp.comparable && cmp.pctVsMedian !== null && cmp.position) {
    return (
      <div className={cmp.position === 'within' ? 'text-[#475569]' : 'text-[#b45309]'}>
        <div className="font-medium tabular-nums">
          <span className="whitespace-nowrap">{formatPct(cmp.pctVsMedian)}</span> vs mediana
        </div>
        <div>{POSITION_LABEL[cmp.position]}</div>
      </div>
    )
  }
  if (cmp.reason === 'currency') return <span className="text-[#94a3b8]">Moneda distinta a la referencia</span>
  if (!hasAnalysis) return <span className="text-[#94a3b8]">Sin análisis de mercado</span>
  return <span className="text-[#94a3b8]">—</span>
}

function QuoteSummary({ totals }: { totals: ReturnType<typeof quoteTotals> }) {
  const noQuantities = totals.itemsWithQuantity === 0
  return (
    <div className="flex flex-wrap items-baseline gap-x-6 gap-y-2 rounded-lg bg-[#f8fafc] px-4 py-3 text-sm text-[#0c1e3c]">
      <span className="font-medium">
        Cotizaste {totals.quoted} de {totals.items} {totals.items === 1 ? 'ítem' : 'ítems'}
      </span>
      {noQuantities ? (
        // Convenio marco: no fixed quantities, so no totals — unit prices only.
        <>
          <span className="text-[#475569]">Convenio marco / sin cantidades: se cotiza precio unitario</span>
          {totals.avgVsMedian && (
            <span className="text-[#475569]">
              Promedio vs mediana:{' '}
              <span className="whitespace-nowrap font-medium tabular-nums">{formatPct(totals.avgVsMedian.pct)}</span>{' '}
              <span className="text-xs text-[#94a3b8]">
                ({totals.avgVsMedian.itemsCompared}{' '}
                {totals.avgVsMedian.itemsCompared === 1 ? 'ítem comparable' : 'ítems comparables'})
              </span>
            </span>
          )}
        </>
      ) : (
        <>
          {totals.byCurrency.map((t) => (
            <span key={t.currency} className="tabular-nums">
              Total sin IVA <Money value={t.subtotal} currency={t.currency} /> · IVA{' '}
              <Money value={t.iva} currency={t.currency} /> ·{' '}
              <span className="font-semibold">
                Total con IVA <Money value={t.total} currency={t.currency} />
              </span>
            </span>
          ))}
          {totals.quotedWithoutQuantity > 0 && (
            <span className="text-xs text-[#6b7280]">
              Los totales incluyen solo los ítems con cantidad ({totals.quotedWithoutQuantity}{' '}
              {totals.quotedWithoutQuantity === 1 ? 'ítem cotizado no tiene' : 'ítems cotizados no tienen'} cantidad).
            </span>
          )}
          {totals.vsMedian && (
            <span className="text-[#475569]">
              vs. total a mediana: <span className="font-medium tabular-nums">{formatPct(totals.vsMedian.pct)}</span>{' '}
              <span className="text-xs text-[#94a3b8]">
                ({totals.vsMedian.itemsCompared}{' '}
                {totals.vsMedian.itemsCompared === 1 ? 'ítem comparable' : 'ítems comparables'})
              </span>
            </span>
          )}
        </>
      )}
    </div>
  )
}
