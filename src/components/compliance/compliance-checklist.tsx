'use client'

import { useEffect, useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Card, CardBody } from '@/components/ui/card'
import { Toast, type ToastType } from '@/components/ui/toast'
import { RequirementBadgeChip } from '@/components/opportunity/requirement-badge'
import { setRequirementCheck, type RequirementCheckView } from '@/lib/actions/requirement-checks'
import type { StoredConditions } from '@/lib/tender-conditions/stored'
import type { ConditionsStatus } from '@/lib/tender-conditions/view'
import type { CheckStatus } from '@/lib/compliance/checks'
import {
  buildChecklist,
  deadlineText,
  dueText,
  type ChecklistRow,
  type QuoteIssue,
} from '@/lib/compliance/checklist'
import { URGENCY_META } from '@/lib/urgency-utils'

const POLL_MS = 5000
const POLL_LIMIT_MS = 15 * 60 * 1000

export interface ComplianceChecklistProps {
  opportunityId: string
  /** The call's shared conditions; null when the call has none. */
  conditionsStatus: ConditionsStatus | null
  conditions: StoredConditions | null
  arceOpening: string | null
  checks: RequirementCheckView[]
  /** Requirement keys the current proposal covers; null while there is no proposal. */
  coveredKeys: string[] | null
  proposalText: string | null
  quoteIssues: QuoteIssue[]
  /** Tooltip of the disabled controls; null when the checklist can be edited. */
  readOnlyTooltip: string | null
  /** Ask for a new proposal (IN_PROPOSAL not covered). */
  onRegenerateHref?: string
}

/** The flags behind a row's badge (for the shared chip). */
function badgeProps(row: ChecklistRow) {
  return {
    exclusionary: row.badge === 'EXCLUYENTE' || row.badge === 'CONDICIONAL',
    mandatory: row.badge === 'EXCLUYENTE' || row.badge === 'OBLIGATORIO',
  }
}

/** The requirement in Detalle (Condiciones para presentarse), scrolled into view. */
function PliegoLink({ opportunityId, rowKey }: { opportunityId: string; rowKey: string }) {
  return (
    <a href={`/oportunidades/${opportunityId}?tab=detalle#req-${rowKey}`} className="text-xs text-[#0891b2] hover:underline">
      Ver requisito
    </a>
  )
}

function Due({ row }: { row: ChecklistRow }) {
  const text = dueText(row)
  if (!text) return null
  const tone = row.urgency ? URGENCY_META[row.urgency].textClass : 'text-[#64748b]'
  return <span className={`text-xs ${tone}`}>{text}</span>
}

function Group({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section>
      <h4 className="text-xs font-semibold uppercase tracking-wide text-[#6b7280]">{title}</h4>
      {hint && <p className="text-xs text-[#94a3b8]">{hint}</p>}
      <ul className="mt-1.5 divide-y divide-[#f1f5f9] rounded-md border border-[#e2e8f0]">{children}</ul>
    </section>
  )
}

const ORPHAN_STATUS: Record<CheckStatus, string> = { DONE: 'Hecho', NA: 'No aplica', PENDING: 'Pendiente' }

const STATUS_CHIP: Record<'COVERED' | 'NOT_COVERED' | 'NO_PROPOSAL', { label: string; className: string }> = {
  COVERED: { label: 'Cubierto', className: 'bg-emerald-100 text-emerald-800' },
  NOT_COVERED: { label: 'No cubierto', className: 'bg-red-100 text-red-700' },
  NO_PROPOSAL: { label: 'Sin propuesta', className: 'bg-gray-100 text-gray-600' },
}

export function ComplianceChecklist(props: ComplianceChecklistProps) {
  const { opportunityId, conditionsStatus, conditions, readOnlyTooltip } = props
  const router = useRouter()
  const [checks, setChecks] = useState<Map<string, { status: CheckStatus; note: string | null }>>(
    () => new Map(props.checks.map((c) => [c.requirementKey, { status: c.status, note: c.note }]))
  )
  const [openNote, setOpenNote] = useState<string | null>(null)
  const [, startTransition] = useTransition()
  const [toast, setToast] = useState<{ message: string; type: ToastType } | null>(null)
  const readOnly = readOnlyTooltip !== null

  const generating = conditionsStatus === 'PENDING' || conditionsStatus === 'RUNNING'
  useEffect(() => {
    if (!generating) return
    const started = Date.now()
    const timer = setInterval(() => {
      if (Date.now() - started > POLL_LIMIT_MS) clearInterval(timer)
      else router.refresh()
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [generating, router])

  const list = useMemo(
    () =>
      conditions && conditionsStatus === 'READY'
        ? buildChecklist({
            conditions,
            arceOpening: props.arceOpening,
            checks,
            coverage: props.coveredKeys ? { covered: new Set(props.coveredKeys) } : null,
            proposalText: props.proposalText,
            quoteIssues: props.quoteIssues,
          })
        : null,
    [conditions, conditionsStatus, props.arceOpening, checks, props.coveredKeys, props.proposalText, props.quoteIssues]
  )

  function save(key: string, status: CheckStatus, note: string | null) {
    const before = checks.get(key) ?? null
    setChecks((m) => new Map(m).set(key, { status, note }))
    startTransition(async () => {
      try {
        const result = await setRequirementCheck(opportunityId, { requirementKey: key, status, note: note ?? '' })
        if (!result.ok) throw new Error(result.message)
      } catch (error) {
        setChecks((m) => {
          const next = new Map(m)
          if (before) next.set(key, before)
          else next.delete(key)
          return next
        })
        setToast({ message: error instanceof Error ? error.message : 'No se pudo guardar', type: 'error' })
      }
    })
  }

  let body: React.ReactNode
  if (!conditions || conditionsStatus !== 'READY') {
    body = (
      <p className="text-sm text-[#64748b]">
        {conditionsStatus === 'NO_DOCUMENTS'
          ? 'Sin pliego legible: no hay requisitos para verificar. Consultá los adjuntos en ARCE.'
          : conditionsStatus === 'FAILED'
            ? 'No pudimos extraer las condiciones del pliego; reintentá desde Consultar pliego.'
            : conditionsStatus === null
              ? 'Todavía no tenemos las condiciones de este llamado; consultá el pliego en ARCE.'
              : 'Las condiciones del pliego se están generando…'}
      </p>
    )
  } else if (list) {
    const blocking = list.blockingExclusionary.length
    body = (
      <div className="space-y-5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
          <span className="font-semibold text-[#0c1e3c]">
            {list.ready} de {list.total} requisitos listos
          </span>
          <span className="text-[#475569]">
            · {list.pendingExternal} gestion{list.pendingExternal === 1 ? '' : 'es'} pendiente{list.pendingExternal === 1 ? '' : 's'}
          </span>
          {list.nextDeadline && (
            <span className={list.nextDeadline.urgency ? URGENCY_META[list.nextDeadline.urgency].textClass : 'text-[#475569]'}>
              · {deadlineText(list.nextDeadline)}
            </span>
          )}
          {blocking > 0 && (
            <span className="font-medium text-red-700">
              · {blocking} excluyente{blocking === 1 ? '' : 's'} pendiente{blocking === 1 ? '' : 's'}
            </span>
          )}
          {list.dataToComplete > 0 && (
            <a href="#datos-para-completar" className="text-amber-700 hover:underline">
              · {list.dataToComplete} dato{list.dataToComplete === 1 ? '' : 's'} para completar ↓
            </a>
          )}
        </div>

        {(list.inProposal.length > 0 || list.quoteIssues.length > 0 || list.quoting) && (
          <Group title="Lo resuelve la propuesta" hint="Se verifica solo, con el texto de la propuesta y Mi cotización.">
            {(list.quoting || list.quoteIssues.length > 0) && (
              <li className="px-3 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium text-[#0c1e3c]">Forma de cotizar</span>
                  {list.quoting && (
                    <>
                      <RequirementBadgeChip r={badgeProps(list.quoting)} />
                      {(() => {
                        const chip = STATUS_CHIP[list.quoting.status as keyof typeof STATUS_CHIP] ?? STATUS_CHIP.NO_PROPOSAL
                        return <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${chip.className}`}>{chip.label}</span>
                      })()}
                    </>
                  )}
                  <a href={`/oportunidades/${opportunityId}?tab=detalle#forma-de-cotizar`} className="text-xs text-[#0891b2] hover:underline">
                    Ver forma de cotizar
                  </a>
                </div>
                {list.quoting?.missingText && <p className="mt-0.5 text-xs text-red-700">{list.quoting.missingText}</p>}
                {list.quoteIssues.length > 0 && (
                  <ul className="mt-1 space-y-0.5">
                    {list.quoteIssues.map((issue, i) => (
                      <li
                        key={i}
                        className={`text-xs ${
                          issue.level === 'error' ? 'text-red-700' : issue.level === 'warning' ? 'text-amber-700' : 'text-[#475569]'
                        }`}
                      >
                        {issue.message}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            )}
            {list.inProposal.map((row) => {
              const chip = STATUS_CHIP[row.status as keyof typeof STATUS_CHIP] ?? STATUS_CHIP.NO_PROPOSAL
              return (
                <li key={row.key} className="px-3 py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`text-sm ${row.badge === 'EXCLUYENTE' && row.status !== 'COVERED' ? 'text-red-700' : 'text-[#0c1e3c]'}`}>
                      {row.title}
                    </span>
                    <RequirementBadgeChip r={badgeProps(row)} />
                    <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${chip.className}`}>{chip.label}</span>
                    <Due row={row} />
                    <PliegoLink opportunityId={opportunityId} rowKey={row.key} />
                  </div>
                  {row.missingText && (
                    <p className="mt-0.5 text-xs text-red-700">
                      {row.missingText}
                      {props.onRegenerateHref && (
                        <a href={props.onRegenerateHref} className="ml-2 font-medium underline">
                          Regenerar
                        </a>
                      )}
                    </p>
                  )}
                </li>
              )
            })}
          </Group>
        )}

        {list.external.length > 0 && (
          <Group title="Gestiones fuera de la propuesta">
            {list.external.map((row) => {
              const pendingExclusionary = row.badge === 'EXCLUYENTE' && row.status === 'PENDING'
              return (
                <li key={row.key} className="px-3 py-2">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <label className="flex items-center gap-2" title={readOnlyTooltip ?? undefined}>
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-[#06b6d4] disabled:cursor-not-allowed"
                        checked={row.status === 'DONE'}
                        disabled={readOnly || row.status === 'NA'}
                        onChange={(e) => save(row.key, e.target.checked ? 'DONE' : 'PENDING', row.note)}
                      />
                      <span
                        className={`text-sm ${
                          row.status === 'NA' ? 'text-[#94a3b8] line-through' : pendingExclusionary ? 'text-red-700' : 'text-[#0c1e3c]'
                        }`}
                      >
                        {row.title}
                      </span>
                    </label>
                    <RequirementBadgeChip r={badgeProps(row)} />
                    {row.status === 'PENDING' && <Due row={row} />}
                    <button
                      type="button"
                      className="text-xs text-[#64748b] hover:underline disabled:cursor-not-allowed disabled:no-underline"
                      disabled={readOnly}
                      title={readOnlyTooltip ?? undefined}
                      onClick={() => save(row.key, row.status === 'NA' ? 'PENDING' : 'NA', row.note)}
                    >
                      {row.status === 'NA' ? 'Sí aplica' : 'No aplica'}
                    </button>
                    <button
                      type="button"
                      className="text-xs text-[#64748b] hover:underline"
                      onClick={() => setOpenNote(openNote === row.key ? null : row.key)}
                    >
                      {row.note ? 'Nota ✎' : 'Nota'}
                    </button>
                    <PliegoLink opportunityId={opportunityId} rowKey={row.key} />
                  </div>
                  {row.note && openNote !== row.key && <p className="mt-0.5 pl-6 text-xs text-[#64748b]">{row.note}</p>}
                  {openNote === row.key && (
                    <textarea
                      className="mt-1 w-full rounded-md border border-[#e2e8f0] p-2 text-sm disabled:bg-[#f8fafc]"
                      rows={2}
                      maxLength={1000}
                      defaultValue={row.note ?? ''}
                      disabled={readOnly}
                      title={readOnlyTooltip ?? undefined}
                      placeholder="Ej.: visita coordinada con el encargado para el martes"
                      onBlur={(e) => {
                        const note = e.target.value.trim() || null
                        if (note !== row.note) save(row.key, checks.get(row.key)?.status ?? 'PENDING', note)
                      }}
                    />
                  )}
                </li>
              )
            })}
          </Group>
        )}

        {list.orphans.length > 0 && (
          <details className="rounded-md border border-[#e2e8f0] px-3 py-2">
            <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wide text-[#6b7280]">
              Ya no figuran en el pliego actual ({list.orphans.length})
            </summary>
            <p className="mt-1 text-xs text-[#94a3b8]">
              El pliego se actualizó y estos requisitos ya no aparecen; conservamos tus marcas.
            </p>
            <ul className="mt-1.5 space-y-1">
              {list.orphans.map((o) => (
                <li key={o.key} className="text-sm text-[#475569]">
                  <span className="line-through decoration-[#cbd5e1]">{o.title}</span>{' '}
                  <span className="text-xs text-[#64748b]">· {ORPHAN_STATUS[o.status]}</span>
                  {o.note && <span className="text-xs text-[#94a3b8]"> · {o.note}</span>}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    )
  }

  return (
    <Card>
      <CardBody className="space-y-3">
        <h3 className="font-semibold text-[#0c1e3c]">Cumplimiento</h3>
        {body}
      </CardBody>
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </Card>
  )
}
