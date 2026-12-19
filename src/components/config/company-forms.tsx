'use client'

import { useEffect, useState, useTransition, type ChangeEvent, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { TagInput } from '@/components/ui/tag-input'
import { Button } from '@/components/ui/button'
import { Toast, type ToastType } from '@/components/ui/toast'
import { useCanManage } from '@/components/company/read-only-context'
import { cn } from '@/lib/cn'
import { updateCompanyConfig, updateCompanyProfile } from '@/lib/actions/config'
import { suggestCompanyKeywords, type KeywordSuggestionsResult } from '@/lib/actions/keyword-suggestions'
import { applyKeywordSuggestions } from '@/lib/keywords/pliego-vocabulary'
import { KeywordSuggestionsPanel, type AcceptedSuggestions } from '@/components/config/keyword-suggestions-panel'
import { FiscalIdsFields } from '@/components/config/fiscal-ids-fields'
import { validateFiscalIds } from '@/lib/rut-uy'

// "Mi empresa" split into two tabs, each its own form + explicit "Guardar".
// - "Perfil de búsqueda": what feeds the screening (CompanyConfig.description,
//   capabilities, relevantKeywords) — persisted via updateCompanyConfig, which
//   already handled these fields.
// - "Datos para propuestas": the CompanyProfile identity/branding/description
//   used when generating proposals — persisted via updateCompanyProfile.
// Switching tabs with unsaved changes asks for confirmation before discarding.

export interface SearchProfileValues {
  description: string
  capabilities: string[]
  relevantKeywords: string[]
}

export interface ProposalDataValues {
  legalName: string
  rut: string
  isPyme: boolean
  logoUrl: string
  brandColorPrimary: string
  brandColorSecondary: string
  longDescription: string
  founded: string
  teamSize: string
  caseStudies: string
  certifications: string
  differentiators: string
  proposalTemplate: string
}

type TabKey = 'busqueda' | 'propuestas'

const TABS: { key: TabKey; label: string }[] = [
  { key: 'busqueda', label: 'Perfil de búsqueda' },
  { key: 'propuestas', label: 'Datos para propuestas' },
]

// A logo pasted/uploaded as a data URL is stored inline in the DB; keep it small.
const MAX_LOGO_BYTES = 500_000

const inputClass =
  'w-full rounded-lg border border-[#e0f2fe] px-3 py-2 text-sm text-[#0c1e3c] outline-none focus:border-[#06b6d4] focus:ring-1 focus:ring-[#06b6d4]'

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-[#e0f2fe] py-6 first:border-t-0 first:pt-0">
      <h2 className="mb-4 text-lg font-semibold text-[#0c1e3c]">{title}</h2>
      <div className="space-y-4">{children}</div>
    </section>
  )
}

function Field({ label, helper, children }: { label: string; helper?: string; children: ReactNode }) {
  return (
    <div>
      <label className="mb-1 block text-sm font-medium text-[#0c1e3c]">{label}</label>
      {children}
      {helper && <p className="mt-1 text-xs text-[#6b7280]">{helper}</p>}
    </div>
  )
}

function SaveBar({ dirty, isPending }: { dirty: boolean; isPending: boolean }) {
  return (
    <div className="flex items-center justify-end gap-3">
      {dirty && !isPending && <span className="text-xs text-[#b45309]">Cambios sin guardar</span>}
      <Button type="submit" disabled={!dirty || isPending}>
        {isPending ? 'Guardando…' : 'Guardar'}
      </Button>
    </div>
  )
}

export function CompanyForms({
  initialSearch,
  initialProposal,
  initialTab,
}: {
  initialSearch: SearchProfileValues
  initialProposal: ProposalDataValues
  initialTab: TabKey
}) {
  const router = useRouter()
  const [tab, setTab] = useState<TabKey>(initialTab)
  // A link to another tab of this page (e.g. the fiscal-ids notice) changes the URL only.
  useEffect(() => setTab(initialTab), [initialTab])
  const [toast, setToast] = useState<{ message: string; type: ToastType } | null>(null)
  // Read-only (viewer or admin "ver como"): fields disabled, no save buttons.
  const canManage = useCanManage()

  // Each form keeps its edited values plus the last-saved snapshot, so "dirty"
  // is a plain comparison and a save simply advances the snapshot.
  const [search, setSearch] = useState<SearchProfileValues>(initialSearch)
  const [searchSaved, setSearchSaved] = useState<SearchProfileValues>(initialSearch)
  const [proposal, setProposal] = useState<ProposalDataValues>(initialProposal)
  const [proposalSaved, setProposalSaved] = useState<ProposalDataValues>(initialProposal)
  const [showFiscalErrors, setShowFiscalErrors] = useState(false)
  const [logoError, setLogoError] = useState<string | null>(null)

  const [isSaving, startSaving] = useTransition()
  // "Sugerir palabras clave": the on-demand suggestions, and the exclusions
  // accepted from them (saved together with the search profile).
  const [keywordSuggestions, setKeywordSuggestions] = useState<KeywordSuggestionsResult | null>(null)
  const [pendingExclusions, setPendingExclusions] = useState<string[] | null>(null)
  const [isSuggesting, startSuggesting] = useTransition()

  const searchDirty = JSON.stringify(search) !== JSON.stringify(searchSaved) || pendingExclusions !== null
  const proposalDirty = JSON.stringify(proposal) !== JSON.stringify(proposalSaved)
  const currentDirty = tab === 'busqueda' ? searchDirty : proposalDirty

  function switchTab(next: TabKey) {
    if (next === tab) return
    if (
      currentDirty &&
      !window.confirm(
        'Tenés cambios sin guardar en esta pestaña. Si cambiás de pestaña se van a descartar. ¿Querés continuar?'
      )
    ) {
      return
    }
    // Discard the current tab's unsaved edits.
    if (tab === 'busqueda') {
      setSearch(searchSaved)
      setPendingExclusions(null)
      setKeywordSuggestions(null)
    } else setProposal(proposalSaved)
    setTab(next)
    router.replace(`/perfil?tab=${next}`, { scroll: false })
  }

  function saveSearch(event: React.FormEvent) {
    event.preventDefault()
    startSaving(async () => {
      try {
        const result = await updateCompanyConfig({
          description: search.description,
          capabilities: search.capabilities,
          relevantKeywords: search.relevantKeywords,
          ...(pendingExclusions !== null ? { excludedKeywords: pendingExclusions } : {}),
        })
        if (!result.ok) {
          setToast({ message: result.message, type: 'error' })
          return
        }
        setSearchSaved(search)
        setPendingExclusions(null)
        setToast({ message: 'Perfil de búsqueda guardado', type: 'success' })
      } catch {
        setToast({ message: 'No se pudo guardar. Intentá de nuevo.', type: 'error' })
      }
    })
  }

  function suggestKeywords() {
    startSuggesting(async () => {
      try {
        const result = await suggestCompanyKeywords({
          description: search.description,
          capabilities: search.capabilities,
          relevantKeywords: search.relevantKeywords,
        })
        if (!result.ok) {
          setToast({ message: result.message, type: 'error' })
          return
        }
        setKeywordSuggestions(result.data)
      } catch {
        setToast({ message: 'No se pudieron generar sugerencias. Intentá de nuevo.', type: 'error' })
      }
    })
  }

  function applyKeywords(accepted: AcceptedSuggestions) {
    if (!keywordSuggestions) return
    const exclusions = pendingExclusions ?? keywordSuggestions.currentExclusions
    const next = applyKeywordSuggestions({ keywords: search.relevantKeywords, exclusions }, accepted)
    setSearch((p) => ({ ...p, relevantKeywords: next.keywords }))
    if (accepted.addExclusions.length > 0) setPendingExclusions(next.exclusions)
    setKeywordSuggestions(null)
    setToast({ message: 'Sugerencias aplicadas. Revisalas y apretá «Guardar».', type: 'success' })
  }

  function saveProposal(event: React.FormEvent) {
    event.preventDefault()
    const fiscal = validateFiscalIds({ legalName: proposal.legalName, rut: proposal.rut }, false)
    if (!fiscal.ok) {
      setShowFiscalErrors(true)
      setToast({ message: fiscal.rutError ?? fiscal.legalNameError ?? 'Revisá el RUT y la razón social', type: 'error' })
      return
    }
    startSaving(async () => {
      try {
        const result = await updateCompanyProfile({ ...proposal })
        if (!result.ok) {
          setToast({ message: result.message, type: 'error' })
          return
        }
        setProposalSaved(proposal)
        setToast({ message: 'Datos para propuestas guardados', type: 'success' })
      } catch {
        setToast({ message: 'No se pudo guardar. Intentá de nuevo.', type: 'error' })
      }
    })
  }

  function setProposalField<K extends keyof ProposalDataValues>(key: K, value: ProposalDataValues[K]) {
    setProposal((prev) => ({ ...prev, [key]: value }))
  }

  function onLogoFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = '' // allow re-selecting the same file
    if (!file) return
    setLogoError(null)
    if (!file.type.startsWith('image/')) {
      setLogoError('El archivo debe ser una imagen.')
      return
    }
    if (file.size > MAX_LOGO_BYTES) {
      setLogoError('El logo debe pesar menos de 500 KB. Usá una URL para imágenes grandes.')
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') setProposalField('logoUrl', reader.result)
    }
    reader.onerror = () => setLogoError('No se pudo leer el archivo.')
    reader.readAsDataURL(file)
  }

  return (
    <div className="space-y-5">
      <div role="tablist" aria-label="Secciones de la empresa" className="flex gap-1 border-b border-[#e0f2fe]">
        {TABS.map((t) => {
          const active = t.key === tab
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => switchTab(t.key)}
              className={cn(
                '-mb-px border-b-2 px-4 py-2.5 text-sm font-medium transition-colors',
                active
                  ? 'border-[#06b6d4] text-[#0c1e3c]'
                  : 'border-transparent text-[#6b7280] hover:text-[#0c1e3c]'
              )}
            >
              {t.label}
            </button>
          )
        })}
      </div>

      {!canManage && (
        <p className="rounded-lg border border-[#e0f2fe] bg-[#f8fafc] px-4 py-2 text-sm text-[#6b7280]">
          <i className="ti ti-lock mr-1" aria-hidden />
          Solo lectura: no podés modificar estos datos.
        </p>
      )}

      {tab === 'busqueda' ? (
        <form onSubmit={saveSearch}>
          <fieldset disabled={!canManage} className="min-w-0 space-y-5">
            <div className="rounded-xl border border-[#e0f2fe] bg-white p-6 shadow-sm">
              <Section title="Perfil de búsqueda">
                <Field
                  label="Descripción para la búsqueda"
                  helper="La usa la IA para decidir qué licitaciones te sirven. Los cambios se aplican desde la próxima corrida."
                >
                  <textarea
                    rows={5}
                    value={search.description}
                    onChange={(e) => setSearch((p) => ({ ...p, description: e.target.value }))}
                    placeholder="Ej: Desarrollamos software a medida y brindamos soporte técnico para organismos públicos…"
                    className={inputClass}
                  />
                </Field>
                <Field
                  label="Capacidades"
                  helper="Las capacidades se usan para que la IA evalúe la relevancia de cada licitación."
                >
                  <TagInput
                    values={search.capabilities}
                    onChange={(v) => setSearch((p) => ({ ...p, capabilities: v }))}
                    placeholder="Agregar capacidad y Enter"
                  />
                </Field>
                <Field
                  label="Keywords relevantes"
                  helper="Términos que describen tu rubro. Se usan para filtrar los llamados que llegan a la IA."
                >
                  <TagInput
                    values={search.relevantKeywords}
                    onChange={(v) => setSearch((p) => ({ ...p, relevantKeywords: v }))}
                    placeholder="Agregar keyword y Enter"
                  />
                </Field>
                {canManage && (
                  <div className="space-y-3">
                    <Button type="button" variant="secondary" onClick={suggestKeywords} disabled={isSuggesting}>
                      {isSuggesting ? 'Generando sugerencias…' : 'Sugerir palabras clave'}
                    </Button>
                    {pendingExclusions !== null && (
                      <p className="text-xs text-[#b45309]">
                        Al guardar también se agregan las exclusiones que aceptaste (las ves en Configuración → Filtros).
                      </p>
                    )}
                    {keywordSuggestions && (
                      <KeywordSuggestionsPanel
                        suggestions={keywordSuggestions}
                        onApply={applyKeywords}
                        onDiscard={() => setKeywordSuggestions(null)}
                      />
                    )}
                  </div>
                )}
              </Section>
            </div>
            {canManage && <SaveBar dirty={searchDirty} isPending={isSaving} />}
          </fieldset>
        </form>
      ) : (
        <form onSubmit={saveProposal}>
          <fieldset disabled={!canManage} className="min-w-0 space-y-5">
            <div className="rounded-xl border border-[#e0f2fe] bg-white p-6 shadow-sm">
              <Section title="Identidad">
                <FiscalIdsFields
                  legalName={proposal.legalName}
                  rut={proposal.rut}
                  required={false}
                  showErrors={showFiscalErrors}
                  inputClass={inputClass}
                  onChange={(field, value) => setProposalField(field, value)}
                />
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="flex items-end pb-2">
                    <label className="flex cursor-pointer items-center gap-2 text-sm text-[#0c1e3c]">
                      <input
                        type="checkbox"
                        checked={proposal.isPyme}
                        onChange={(e) => setProposalField('isPyme', e.target.checked)}
                        className="h-4 w-4 rounded border-[#cbd5e1] text-[#06b6d4] focus:ring-[#06b6d4]"
                      />
                      ¿Es PYME?
                    </label>
                  </div>
                </div>

                <Field label="Logo" helper="Subí una imagen (máx. 500 KB) o pegá la URL de tu logo.">
                  <div className="flex flex-wrap items-center gap-3">
                    {proposal.logoUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={proposal.logoUrl}
                        alt="Logo de la empresa"
                        className="h-14 w-14 rounded-lg border border-[#e0f2fe] object-contain"
                      />
                    ) : (
                      <div className="flex h-14 w-14 items-center justify-center rounded-lg border border-dashed border-[#cbd5e1] text-[#94a3b8]">
                        <i className="ti ti-photo" aria-hidden />
                      </div>
                    )}
                    <label className="cursor-pointer rounded-lg border border-[#e0f2fe] bg-white px-3 py-2 text-sm text-[#0c1e3c] transition-colors hover:bg-[#f0f9ff]">
                      <i className="ti ti-upload mr-1" aria-hidden />
                      Subir imagen
                      <input type="file" accept="image/*" onChange={onLogoFile} className="hidden" />
                    </label>
                    {proposal.logoUrl && (
                      <button
                        type="button"
                        onClick={() => setProposalField('logoUrl', '')}
                        className="text-sm text-[#6b7280] hover:text-[#dc2626]"
                      >
                        Quitar
                      </button>
                    )}
                  </div>
                  <input
                    type="url"
                    value={proposal.logoUrl.startsWith('data:') ? '' : proposal.logoUrl}
                    onChange={(e) => setProposalField('logoUrl', e.target.value)}
                    placeholder="https://…/logo.png"
                    className={`${inputClass} mt-2`}
                  />
                  {logoError && <p className="mt-1 text-xs text-[#dc2626]">{logoError}</p>}
                </Field>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field label="Color primario de marca">
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={proposal.brandColorPrimary}
                        onChange={(e) => setProposalField('brandColorPrimary', e.target.value)}
                        className="h-9 w-12 cursor-pointer rounded border border-[#e0f2fe]"
                      />
                      <input
                        type="text"
                        value={proposal.brandColorPrimary}
                        onChange={(e) => setProposalField('brandColorPrimary', e.target.value)}
                        className={inputClass}
                      />
                    </div>
                  </Field>
                  <Field label="Color secundario de marca">
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={proposal.brandColorSecondary}
                        onChange={(e) => setProposalField('brandColorSecondary', e.target.value)}
                        className="h-9 w-12 cursor-pointer rounded border border-[#e0f2fe]"
                      />
                      <input
                        type="text"
                        value={proposal.brandColorSecondary}
                        onChange={(e) => setProposalField('brandColorSecondary', e.target.value)}
                        className={inputClass}
                      />
                    </div>
                  </Field>
                </div>
              </Section>

              <Section title="Descripción">
                <Field
                  label="Descripción para propuestas"
                  helper="Aparece en las propuestas que generás."
                >
                  <textarea
                    rows={6}
                    value={proposal.longDescription}
                    onChange={(e) => setProposalField('longDescription', e.target.value)}
                    className={inputClass}
                  />
                </Field>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field label="Fundada en">
                    <input
                      type="text"
                      value={proposal.founded}
                      onChange={(e) => setProposalField('founded', e.target.value)}
                      placeholder="2015"
                      className={inputClass}
                    />
                  </Field>
                  <Field label="Tamaño del equipo">
                    <input
                      type="text"
                      value={proposal.teamSize}
                      onChange={(e) => setProposalField('teamSize', e.target.value)}
                      placeholder="50-100 personas"
                      className={inputClass}
                    />
                  </Field>
                </div>
              </Section>

              <Section title="Material para propuestas">
                <Field
                  label="Casos de éxito"
                  helper="Describí proyectos relevantes realizados. La IA los usará para personalizar propuestas."
                >
                  <textarea
                    rows={6}
                    value={proposal.caseStudies}
                    onChange={(e) => setProposalField('caseStudies', e.target.value)}
                    placeholder="Ejemplo: Implementamos una plataforma de gestión de turnos para el Ministerio de Salud Pública (2022), reduciendo tiempos de espera en un 40%…"
                    className={inputClass}
                  />
                </Field>
                <Field label="Certificaciones">
                  <input
                    type="text"
                    value={proposal.certifications}
                    onChange={(e) => setProposalField('certifications', e.target.value)}
                    placeholder="ISO 27001, CMMI Level 3"
                    className={inputClass}
                  />
                </Field>
                <Field
                  label="Diferenciadores"
                  helper="¿Qué hace única a tu empresa? La IA lo destacará en las propuestas."
                >
                  <textarea
                    rows={4}
                    value={proposal.differentiators}
                    onChange={(e) => setProposalField('differentiators', e.target.value)}
                    className={inputClass}
                  />
                </Field>
                <Field
                  label="Plantilla de propuesta"
                  helper="Instrucciones adicionales para la IA al generar propuestas. Ej: 'Siempre mencionar nuestra experiencia con organismos del Estado' o 'Usar tono formal'."
                >
                  <textarea
                    rows={6}
                    value={proposal.proposalTemplate}
                    onChange={(e) => setProposalField('proposalTemplate', e.target.value)}
                    className={inputClass}
                  />
                </Field>
              </Section>
            </div>
            {canManage && <SaveBar dirty={proposalDirty} isPending={isSaving} />}
          </fieldset>
        </form>
      )}

      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </div>
  )
}
