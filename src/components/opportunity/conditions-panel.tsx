'use client'

import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Card, CardBody } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Toast, type ToastType } from '@/components/ui/toast'
import { AiMarkdown } from '@/components/ui/ai-markdown'
import { useCanManage } from '@/components/company/read-only-context'
import { regenerateConditions, retryConditions } from '@/lib/actions/opportunities'
import type { ConditionsAnalysis } from '@/lib/conditions'
import type { Citation, Requirement } from '@/lib/tender-conditions/schema'
import { effectiveDueAt, reconcileOpening } from '@/lib/tender-conditions/requirements'
import { RequirementBadgeChip } from './requirement-badge'
import type { StoredConditions } from '@/lib/tender-conditions/stored'
import { DOCUMENT_KIND_LABEL } from '@/lib/tender-conditions/document-kind'
import {
  CATEGORY_LABEL,
  conditionsPanelMode,
  formatWallIso,
  keyFacts,
  overviewOf,
  splitRequirements,
  type ConditionsStatus,
  type KeyFact,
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

function KeyFactsStrip({ facts }: { facts: KeyFact[] }) {
  if (facts.length === 0) return null
  return (
    <Section title="Datos clave">
      <dl className="grid grid-cols-1 gap-x-4 gap-y-2 rounded-md border border-[#e2e8f0] bg-[#f8fafc] p-3 sm:grid-cols-2 lg:grid-cols-3">
        {facts.map((f) => (
          <div key={f.key} className="min-w-0">
            <dt className="text-[11px] font-semibold uppercase tracking-wide text-[#64748b]">{f.label}</dt>
            <dd className="flex flex-wrap items-center gap-1.5 text-sm">
              <span className={f.unverified ? 'text-[#94a3b8] line-through' : 'text-[#0c1e3c]'}>{f.value}</span>
              {f.unverified && <ValueNotInQuote />}
            </dd>
            {f.note && <p className="text-xs text-[#64748b]">Según ARCE; {f.note}.</p>}
            {f.citation && <CitationDetails citation={f.citation} />}
          </div>
        ))}
      </dl>
    </Section>
  )
}

function RequirementItem({ r, due }: { r: Requirement; due: string | null }) {
  return (
    <li
      id={`req-${r.key}`}
      className="scroll-mt-24 rounded-md border border-[#e2e8f0] p-2.5 target:border-[#06b6d4] target:ring-2 target:ring-[#06b6d4]/40"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-[#0c1e3c]">{r.title}</span>
        <RequirementBadgeChip r={r} />
        <span className="text-[11px] text-[#94a3b8]">{CATEGORY_LABEL[r.category]}</span>
        {due && (
          <span className={`text-xs ${r.citation.valueVerified === false ? 'text-[#94a3b8] line-through' : 'text-[#64748b]'}`}>
            hasta {formatWallIso(due)}
          </span>
        )}
        {due && r.citation.valueVerified === false && <ValueNotInQuote />}
      </div>
      {r.detail && <p className="mt-1 text-sm text-[#475569]">{r.detail}</p>}
      <CitationDetails citation={r.citation} />
    </li>
  )
}

function StructuredConditions({
  c,
  arceOpening,
  opportunityId,
}: {
  c: StoredConditions
  arceOpening: string | null
  opportunityId: string
}) {
  const opening = reconcileOpening(arceOpening, c.dates.opening)
  const dueOf = (r: Requirement) => effectiveDueAt(r.dueAt, c.dates.opening?.value ?? null, opening)
  const { visible, folded } = splitRequirements(c.requirements)
  const overview = overviewOf(c)
  const particulars = c.particulars ?? []
  // "Ver en el pliego" from the checklist links to #req-<key>: unfold when the target is folded.
  const [showFolded, setShowFolded] = useState(false)
  const foldedKeys = folded.map((r) => r.key).join(',')
  const scrolled = useRef(false)
  useEffect(() => {
    const target = window.location.hash.startsWith('#req-') ? window.location.hash.slice('#req-'.length) : ''
    if (!target || scrolled.current) return
    scrolled.current = true
    if (foldedKeys.split(',').includes(target)) setShowFolded(true)
    requestAnimationFrame(() => document.getElementById(`req-${target}`)?.scrollIntoView({ block: 'center' }))
  }, [foldedKeys])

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

      <Section title="En pocas palabras">
        {overview.legacyMarkdown ? (
          <AiMarkdown className="text-[#334155]">{overview.text}</AiMarkdown>
        ) : (
          <p className="text-sm text-[#334155]">{overview.text}</p>
        )}
        <a href={`/oportunidades/${opportunityId}?tab=detalle`} className="mt-1 inline-block text-xs text-[#0891b2] hover:underline">
          Ver ítems del llamado
        </a>
      </Section>

      <KeyFactsStrip facts={keyFacts(c, arceOpening)} />

      {c.requirementsMissing && (
        <Section title="Requisitos">
          <p className="rounded-md border border-amber-200 bg-amber-50 p-2.5 text-sm text-amber-900">
            No pudimos extraer los requisitos; probá Regenerar.
          </p>
        </Section>
      )}

      {c.requirements.length > 0 && (
        <Section title="Requisitos">
          <ul className="space-y-2">
            {visible.map((r) => (
              <RequirementItem key={r.key} r={r} due={dueOf(r)} />
            ))}
          </ul>
          {folded.length > 0 && (
            <div className="mt-2">
              <button
                type="button"
                className="text-sm text-[#0891b2] hover:underline"
                onClick={() => setShowFolded((v) => !v)}
                aria-expanded={showFolded}
              >
                {showFolded ? 'Ocultar opcionales y condicionales' : `Ver ${folded.length} más (opcionales y condicionales)`}
              </button>
              {showFolded && (
                <ul className="mt-2 space-y-2">
                  {folded.map((r) => (
                    <RequirementItem key={r.key} r={r} due={dueOf(r)} />
                  ))}
                </ul>
              )}
            </div>
          )}
        </Section>
      )}

      {particulars.length > 0 && (
        <Section title="Particularidades">
          <ul className="space-y-1.5">
            {particulars.map((p, i) => (
              <li key={i} className="text-sm text-[#334155]">
                <span className="font-medium text-[#0c1e3c]">{p.title}:</span> {p.detail}
                <CitationDetails citation={p.citation} />
              </li>
            ))}
          </ul>
        </Section>
      )}

      {c.evaluationCriteria.length > 0 && (
        <Section title="Criterios de evaluación">
          <ul className="space-y-1">
            {c.evaluationCriteria.map((e, i) => (
              <li key={i} className="text-sm text-[#334155]">
                {e.criterion}
                {e.weight && <span className="ml-1 text-[#64748b]">({e.weight})</span>}
                <CitationDetails citation={e.citation} />
              </li>
            ))}
          </ul>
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
      body = state?.conditions ? <StructuredConditions c={state.conditions} arceOpening={arceOpening} opportunityId={opportunityId} /> : null
      break
    case 'generating':
      body = (
        <div className="space-y-4">
          <Generating label={mode.hasPrevious ? 'Actualizando las condiciones del pliego…' : 'Generando condiciones del pliego…'} />
          {state?.conditions ? (
            <StructuredConditions c={state.conditions} arceOpening={arceOpening} opportunityId={opportunityId} />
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
            <StructuredConditions c={state.conditions} arceOpening={arceOpening} opportunityId={opportunityId} />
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
