'use client'

import { useEffect, useState, useTransition, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Card, CardBody } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Toast, type ToastType } from '@/components/ui/toast'
import { AiMarkdown } from '@/components/ui/ai-markdown'
import { useCanManage } from '@/components/company/read-only-context'
import { regenerateConditions, retryConditions } from '@/lib/actions/opportunities'
import type { ConditionsAnalysis } from '@/lib/conditions'
import type { Citation, Requirement } from '@/lib/tender-conditions/schema'
import { BADGE_META, effectiveDueAt, reconcileOpening, requirementBadge } from '@/lib/tender-conditions/requirements'
import type { StoredConditions } from '@/lib/tender-conditions/stored'
import { DOCUMENT_KIND_LABEL } from '@/lib/tender-conditions/document-kind'
import {
  CATEGORY_LABEL,
  CURRENCY_LABEL,
  VAT_LABEL,
  conditionsPanelMode,
  formatWallIso,
  groupRequirements,
  type ConditionsStatus,
} from '@/lib/tender-conditions/view'

const POLL_MS = 5000
/** Stop polling after this long; a reload picks it up again. */
const POLL_LIMIT_MS = 15 * 60 * 1000

export interface ConditionsPanelState {
  status: ConditionsStatus
  conditions: StoredConditions | null
}

interface ConditionsPanelProps {
  opportunityId: string
  /** The call's shared conditions (null when the call is not in the shared cache). */
  state: ConditionsPanelState | null
  /** The opportunity's earlier analysis, shown while there is nothing better. */
  legacy: ConditionsAnalysis | null
  /** ARCE's structured opening / reception date (wall ISO): the source of truth for the opening. */
  arceOpening: string | null
}

function CitationDetails({ citation }: { citation: Citation }) {
  return (
    <details className="mt-1 text-xs text-[#64748b]">
      <summary className="cursor-pointer select-none text-[#0891b2] hover:underline">Ver cita</summary>
      <div className="mt-1 space-y-1 rounded-md border border-[#e2e8f0] bg-[#f8fafc] p-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-[#334155]">
            {citation.document}
            {citation.page != null ? ` · pág. ${citation.page}` : ''}
          </span>
          {citation.verified === false && (
            <span
              className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-800"
              title="No encontramos este texto literal en el documento; verificalo en el pliego."
            >
              Sin verificar
            </span>
          )}
        </div>
        <blockquote className="whitespace-pre-wrap border-l-2 border-[#cbd5e1] pl-2 italic">“{citation.quote}”</blockquote>
      </div>
    </details>
  )
}

function ValueNotInQuote() {
  return (
    <span
      className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-800"
      title="La cita existe, pero no contiene este dato: no se usa para alertas ni para el checklist."
    >
      Valor no encontrado en la cita
    </span>
  )
}

function Fact({ label, value, citation }: { label: string; value: ReactNode; citation: Citation | null }) {
  return (
    <div className="py-1.5">
      <div className="flex flex-col gap-0.5 sm:flex-row sm:items-center sm:gap-2">
        <span className="shrink-0 text-sm font-semibold text-[#0c1e3c]">{label}:</span>
        <span className={`text-sm ${citation?.valueVerified === false ? 'text-[#94a3b8] line-through' : 'text-[#334155]'}`}>
          {value}
        </span>
        {citation?.valueVerified === false && <ValueNotInQuote />}
      </div>
      {citation && <CitationDetails citation={citation} />}
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-[#6b7280]">{title}</h4>
      {children}
    </section>
  )
}

function RequirementBadgeChip({ r }: { r: Pick<Requirement, 'exclusionary' | 'mandatory'> }) {
  const meta = BADGE_META[requirementBadge(r)]
  return (
    <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${meta.className}`} title={meta.title}>
      {meta.label}
    </span>
  )
}

function StructuredConditions({ c, arceOpening }: { c: StoredConditions; arceOpening: string | null }) {
  const opening = reconcileOpening(arceOpening, c.dates.opening)
  const dueOf = (r: Requirement) => effectiveDueAt(r.dueAt, c.dates.opening?.value ?? null, opening)
  const q = c.quoting
  const d = c.dates
  const quoting = [
    q.currency && <Fact key="cur" label="Moneda" value={CURRENCY_LABEL[q.currency.value]} citation={q.currency.citation} />,
    q.vatBasis && <Fact key="vat" label="IVA" value={VAT_LABEL[q.vatBasis.value]} citation={q.vatBasis.citation} />,
    q.partialItemsAllowed && (
      <Fact
        key="partial"
        label="Cotización parcial"
        value={q.partialItemsAllowed.value ? 'Se puede cotizar parte de los ítems' : 'Hay que cotizar todos los ítems'}
        citation={q.partialItemsAllowed.citation}
      />
    ),
    q.maxPrice && <Fact key="max" label="Precio máximo" value={q.maxPrice.value} citation={q.maxPrice.citation} />,
    q.priceAdjustment && (
      <Fact key="adj" label="Ajuste de precios" value={q.priceAdjustment.value} citation={q.priceAdjustment.citation} />
    ),
  ].filter(Boolean)
  const dates = [
    d.siteVisit && <Fact key="visit" label="Visita" value={formatWallIso(d.siteVisit.value)} citation={d.siteVisit.citation} />,
    d.questionsDeadline && (
      <Fact
        key="questions"
        label="Consultas hasta"
        value={formatWallIso(d.questionsDeadline.value)}
        citation={d.questionsDeadline.citation}
      />
    ),
    opening && (
      <Fact
        key="opening"
        label="Apertura"
        value={
          <>
            {formatWallIso(opening.value)}
            {opening.pliegoValue && (
              <span className="ml-1 text-xs text-[#64748b]">(según ARCE; el pliego indica {formatWallIso(opening.pliegoValue)})</span>
            )}
          </>
        }
        citation={opening.source === 'PLIEGO' && d.opening ? d.opening.citation : null}
      />
    ),
    d.deliveryMaxDays && (
      <Fact
        key="delivery"
        label="Plazo máximo de entrega"
        value={`${d.deliveryMaxDays.value} días`}
        citation={d.deliveryMaxDays.citation}
      />
    ),
    d.offerValidityDays && (
      <Fact
        key="validity"
        label="Mantenimiento de oferta"
        value={`${d.offerValidityDays.value} días`}
        citation={d.offerValidityDays.citation}
      />
    ),
  ].filter(Boolean)
  const groups = groupRequirements(c.requirements)

  return (
    <div className="space-y-5">
      {c.openingHeld && (
        <div className="rounded-md border border-blue-200 bg-blue-50 p-2.5 text-sm text-[#0c1e3c]">
          <span className="font-medium">El llamado ya tuvo su apertura</span>
          {c.openingHeld.date && ` el ${formatWallIso(c.openingHeld.date)}`}
          {c.openingHeld.offersCount !== null && ` · ${c.openingHeld.offersCount} oferta(s)`}
          <CitationDetails citation={c.openingHeld.citation} />
        </div>
      )}

      <AiMarkdown className="text-[#334155]">{c.summaryMd}</AiMarkdown>

      {quoting.length > 0 && <Section title="Cómo cotizar">{quoting}</Section>}
      {dates.length > 0 && <Section title="Fechas clave">{dates}</Section>}

      {c.requirementsMissing && (
        <Section title="Requisitos">
          <p className="rounded-md border border-amber-200 bg-amber-50 p-2.5 text-sm text-amber-900">
            No pudimos extraer los requisitos; probá Regenerar.
          </p>
        </Section>
      )}

      {groups.length > 0 && (
        <Section title="Requisitos">
          <div className="space-y-3">
            {groups.map((group) => (
              <div key={group.category}>
                <div className="text-sm font-medium text-[#0c1e3c]">{CATEGORY_LABEL[group.category]}</div>
                <ul className="mt-1 space-y-2">
                  {group.items.map((r) => (
                    <li key={r.key} className="rounded-md border border-[#e2e8f0] p-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-[#0c1e3c]">{r.title}</span>
                        <RequirementBadgeChip r={r} />
                        {dueOf(r) && <span className="text-xs text-[#64748b]">hasta {formatWallIso(dueOf(r) ?? '')}</span>}
                        {r.dueAt && r.citation.valueVerified === false && <ValueNotInQuote />}
                      </div>
                      {r.detail && <p className="mt-1 text-sm text-[#475569]">{r.detail}</p>}
                      <CitationDetails citation={r.citation} />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Section>
      )}

      {c.evaluationCriteria.length > 0 && (
        <Section title="Criterios de evaluación">
          {c.evaluationCriteria.map((e, i) => (
            <Fact key={i} label={e.criterion} value={e.weight ?? '—'} citation={e.citation} />
          ))}
        </Section>
      )}

      {c.documents.length > 0 && (
        <p className="text-xs text-[#6b7280]">
          Fuente:{' '}
          {c.documents.map((doc, i) => (
            <span key={doc.url}>
              {i > 0 && ', '}
              <a href={doc.url} target="_blank" rel="noreferrer" className="text-[#0891b2] hover:underline">
                {doc.name}
              </a>
              {doc.kind && ` (${DOCUMENT_KIND_LABEL[doc.kind]})`}
            </span>
          ))}
          {' · '}
          {c.verification.verified} de {c.verification.total} citas verificadas en el texto del documento
          {c.verification.valueMismatches ? ` · ${c.verification.valueMismatches} dato(s) que no figuran en su cita` : ''}.
        </p>
      )}
    </div>
  )
}

function LegacyConditions({ analysis }: { analysis: ConditionsAnalysis }) {
  const rows: [string, string | null][] = [
    ['Experiencia mínima', analysis.experienciaMinima],
    ['Certificaciones', analysis.certificaciones.join(', ') || null],
    ['Garantía', analysis.garantias],
    ['Documentación', analysis.documentacionRequerida.join(', ') || null],
    ['Restricciones', analysis.restricciones.join(', ') || null],
    ['Plazo de ejecución', analysis.plazoEjecucion],
    ['Criterio de evaluación', analysis.criterioEvaluacion],
  ]
  return (
    <div className="space-y-2.5">
      {rows.map(([label, value]) =>
        value ? <Fact key={label} label={label} value={value} citation={null} /> : null
      )}
      <blockquote className="mt-3 border-l-2 border-[#06b6d4] pl-3 italic">
        <AiMarkdown className="text-[#475569]">{analysis.resumenGeneral}</AiMarkdown>
      </blockquote>
    </div>
  )
}

function Generating({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-2 text-sm text-[#475569]" role="status">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-[#06b6d4] border-t-transparent" />
      {label}
    </div>
  )
}

export function ConditionsPanel({ opportunityId, state, legacy, arceOpening }: ConditionsPanelProps) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [toast, setToast] = useState<{ message: string; type: ToastType } | null>(null)
  const canManage = useCanManage()

  const mode = conditionsPanelMode(state ? { status: state.status, hasConditions: state.conditions !== null } : null)
  const generating = mode.kind === 'generating'

  // While generating, refresh the server data (no local loading state, so the
  // panel does not flicker between refreshes).
  useEffect(() => {
    if (!generating) return
    const started = Date.now()
    const timer = setInterval(() => {
      if (Date.now() - started > POLL_LIMIT_MS) clearInterval(timer)
      else router.refresh()
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [generating, router])

  function act(kind: 'regenerate' | 'retry') {
    if (kind === 'regenerate' && !window.confirm('¿Volver a extraer las condiciones del pliego? Consume créditos de API.')) return
    startTransition(async () => {
      try {
        const result = kind === 'regenerate' ? await regenerateConditions(opportunityId) : await retryConditions(opportunityId)
        if (result.ok) router.refresh()
        else setToast({ message: result.message, type: 'error' })
      } catch {
        setToast({ message: 'No se pudo pedir la generación de las condiciones', type: 'error' })
      }
    })
  }

  const showRegenerate = canManage && state !== null && (mode.kind === 'ready' || mode.kind === 'no-documents')

  let body: ReactNode
  switch (mode.kind) {
    case 'ready':
      body = state?.conditions ? <StructuredConditions c={state.conditions} arceOpening={arceOpening} /> : null
      break
    case 'generating':
      body = (
        <div className="space-y-4">
          <Generating label={mode.hasPrevious ? 'Actualizando las condiciones del pliego…' : 'Generando condiciones del pliego…'} />
          {state?.conditions ? (
            <StructuredConditions c={state.conditions} arceOpening={arceOpening} />
          ) : (
            legacy && <LegacyConditions analysis={legacy} />
          )}
        </div>
      )
      break
    case 'no-documents':
      body = (
        <div className="space-y-4">
          <p className="text-sm text-[#475569]">
            El llamado no tiene pliego legible; consultá los adjuntos en ARCE.
          </p>
          {legacy && <LegacyConditions analysis={legacy} />}
        </div>
      )
      break
    case 'failed':
      body = (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-red-200 bg-red-50 p-3">
            <p className="text-sm text-red-800">No pudimos extraer las condiciones del pliego.</p>
            {canManage && (
              <Button variant="secondary" size="sm" onClick={() => act('retry')} disabled={isPending}>
                {isPending ? 'Reintentando…' : 'Reintentar'}
              </Button>
            )}
          </div>
          {state?.conditions ? (
            <StructuredConditions c={state.conditions} arceOpening={arceOpening} />
          ) : (
            legacy && <LegacyConditions analysis={legacy} />
          )}
        </div>
      )
      break
    case 'none':
      body = legacy ? (
        <LegacyConditions analysis={legacy} />
      ) : (
        <p className="text-sm text-[#6b7280]">
          Todavía no tenemos las condiciones de este llamado; consultá el pliego en ARCE.
        </p>
      )
      break
  }

  return (
    <Card>
      <CardBody className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-semibold text-[#0c1e3c]">Condiciones para presentarse</h3>
          {showRegenerate && (
            <Button variant="secondary" size="sm" onClick={() => act('regenerate')} disabled={isPending}>
              {isPending ? 'Pidiendo…' : 'Regenerar'}
            </Button>
          )}
        </div>
        {body}
      </CardBody>
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </Card>
  )
}
