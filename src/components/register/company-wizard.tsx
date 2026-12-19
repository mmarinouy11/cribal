'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { signIn } from 'next-auth/react'
import { TagInput } from '@/components/ui/tag-input'
import { LogoMark } from '@/components/ui/logo'
import { registerCompany } from '@/lib/actions/auth'
import type { GeneratedCompanyConfig } from '@/lib/actions/config'
import { createCompanyForOrganization } from '@/lib/actions/organization'
import { organizationWizardAi, PUBLIC_WIZARD_AI } from '@/components/register/wizard-ai'
import {
  CADENCE_OPTIONS,
  DEFAULT_CADENCE,
  cadenceToLookbackDays,
  type CadenceValue,
} from '@/lib/cadence-options'
import { ValidationStep } from '@/components/register/validation-step'
import type { ClassifiedValidationItem } from '@/lib/register/validation'
import { feedToLabel } from '@/lib/arce/catalog'
import { track } from '@/lib/track'
import { getPlan, registerPlanLine, type PlanId } from '@/content/landing/pricing'
import { REGISTER_COPY } from '@/content/landing/copy'
import { FiscalIdsFields } from '@/components/config/fiscal-ids-fields'
import { newCompanyFiscalIds } from '@/lib/orgs/company-input'

const VALID_PLANS: PlanId[] = ['socio', 'empresa']

const COUNTRIES = [
  'Uruguay',
  'Argentina',
  'Brasil',
  'Chile',
  'Colombia',
  'México',
  'España',
  'Estados Unidos',
  'Otro',
]
const STEP_LABELS = ['Tu empresa', 'Tu cuenta', 'Qué buscás', 'Validá tu config', 'Resumen']
const LAST_STEP = STEP_LABELS.length - 1 // summary step index
const ACCOUNT_STEP = 1
const REGISTER_STEPS = [0, 1, 2, 3, 4]
// Adding a company from the app: same steps without the account one.
const ORGANIZATION_STEPS = [0, 2, 3, 4]

/** Split a free-text capabilities field into a trimmed list. */
function capabilitiesToList(text: string): string[] {
  return text
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter(Boolean)
}

const inputClass =
  'w-full rounded-lg border border-[#e0f2fe] px-3 py-2 text-sm text-[#0c1e3c] outline-none focus:border-[#06b6d4] focus:ring-1 focus:ring-[#06b6d4] disabled:cursor-not-allowed disabled:bg-[#f8fafc] disabled:opacity-60'
const labelClass = 'mb-1 block text-sm font-medium text-[#0c1e3c]'

export type CompanyWizardProps =
  | { mode: 'register' }
  | {
      mode: 'organization'
      organizationId: string
      /** Heading of the card, e.g. "Agregar cliente". */
      title: string
    }

/**
 * The onboarding wizard (company lookup, AI profile, keywords and categories,
 * historical validation, summary). mode 'register': public sign-up with the
 * account step (/register). mode 'organization': adds a company to the
 * caller's organization from the app, without the account step.
 */
export function CompanyWizard(props: CompanyWizardProps) {
  const router = useRouter()
  const isOrg = props.mode === 'organization'
  const organizationId = props.mode === 'organization' ? props.organizationId : null
  const ai = useMemo(
    () => (organizationId ? organizationWizardAi(organizationId) : PUBLIC_WIZARD_AI),
    [organizationId]
  )
  const steps = isOrg ? ORGANIZATION_STEPS : REGISTER_STEPS
  const [step, setStep] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  // Chosen plan from ?plan=… (kept in the URL through the flow). No billing logic.
  const [planId, setPlanId] = useState<PlanId | null>(null)

  useEffect(() => {
    if (isOrg) return
    let chosen: PlanId | null = null
    try {
      const raw = new URLSearchParams(window.location.search).get('plan')
      if (raw && (VALID_PLANS as string[]).includes(raw)) chosen = raw as PlanId
    } catch {
      chosen = null
    }
    setPlanId(chosen)
    track('register_start', { plan: chosen ?? 'none' })
  }, [isOrg])

  // Step 1 (studioName only for plan=socio)
  const [studioName, setStudioName] = useState('')
  const [companyName, setCompanyName] = useState('')
  const [legalName, setLegalName] = useState('')
  const [rut, setRut] = useState('')
  const [showFiscalErrors, setShowFiscalErrors] = useState(false)
  const [country, setCountry] = useState(COUNTRIES[0])
  const [description, setDescription] = useState('')
  const [capabilitiesText, setCapabilitiesText] = useState('')
  const [looking, setLooking] = useState(false)
  const [lookupMessage, setLookupMessage] = useState<string | null>(null)
  const [lookupOk, setLookupOk] = useState(false)
  // Step 2
  const [userName, setUserName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  // Step 3
  const [notificationEmail, setNotificationEmail] = useState('')
  const [config, setConfig] = useState<GeneratedCompanyConfig | null>(null)
  const [generating, setGenerating] = useState(false)
  const [configError, setConfigError] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  // Step 5 (summary) — cadence and email preferences, mapped at submit time.
  const [cadence, setCadence] = useState<CadenceValue>(DEFAULT_CADENCE)
  const [emailOnlyWhenRelevant, setEmailOnlyWhenRelevant] = useState(true)
  // Step 4 (validation)
  const [appliedExclusions, setAppliedExclusions] = useState<string[]>([])
  const [validationItems, setValidationItems] = useState<ClassifiedValidationItem[]>([])
  const [catalogArticleIds, setCatalogArticleIds] = useState<number[]>([])

  const EMPTY_CONFIG: GeneratedCompanyConfig = {
    relevantKeywords: [],
    excludedKeywords: [],
    excludedProducts: [],
    rssFeeds: [],
    minimumScore: 7,
    reasoning: '',
  }

  function buildDescription(): string {
    const suffix = country ? `(País: ${country})` : ''
    return [description.trim(), suffix].filter(Boolean).join(' ')
  }

  async function handleLookup() {
    // Confirm before overwriting content the user already typed.
    if (
      (description.trim() || capabilitiesText.trim()) &&
      !window.confirm('¿Reemplazar el contenido actual con la información encontrada?')
    ) {
      return
    }
    setLooking(true)
    setLookupMessage('Buscando información de tu empresa… esperá unos segundos')

    // Safety cap: if the lookup takes longer than ~30s, re-enable the fields so
    // the user can fill them in by hand. A late result is then ignored so it
    // does not overwrite what they typed in the meantime.
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      setLooking(false)
      setLookupMessage(
        'La búsqueda está demorando más de lo habitual. Completá los campos manualmente.'
      )
    }, 30_000)

    try {
      const result = await ai.lookupCompany(companyName, country)
      if (timedOut) return
      setDescription(result.description)
      setCapabilitiesText(result.capabilities)
      setLookupOk(result.status === 'ok')
      setLookupMessage(
        result.status === 'ok'
          ? 'Información encontrada — podés editarla antes de continuar'
          : result.status === 'error'
            ? (result.message ??
              'No pudimos consultar la información en este momento. Completá los campos manualmente.')
            : 'No encontramos información pública. Completá los campos manualmente.'
      )
    } catch {
      if (timedOut) return
      setLookupOk(false)
      setLookupMessage(
        'No pudimos consultar la información en este momento. Completá los campos manualmente.'
      )
    } finally {
      clearTimeout(timer)
      if (!timedOut) setLooking(false)
    }
  }

  async function runGeneration() {
    const capabilities = capabilitiesToList(capabilitiesText)
    if (!description.trim() && capabilities.length === 0) {
      setConfig(null)
      setConfigError(
        'Completá la descripción de tu empresa para generar una configuración personalizada'
      )
      return
    }
    setGenerating(true)
    setConfigError(null)
    try {
      const result = await ai.generateConfig({
        companyName,
        description: buildDescription(),
        capabilities,
      })
      if (result.error) {
        setConfig(null)
        setConfigError(result.error)
        return
      }
      setConfig(result)
    } catch {
      setConfigError('No se pudo generar la configuración. Intentá de nuevo.')
    } finally {
      setGenerating(false)
    }
  }

  function validateStep(current: number): string | null {
    if (current === 0) {
      if (planId === 'socio' && !studioName.trim()) return REGISTER_COPY.studioNameRequired
      if (!companyName.trim()) return 'El nombre de la empresa es obligatorio'
      const fiscal = newCompanyFiscalIds({ legalName, rut, country })
      if (!fiscal.ok) return fiscal.error
    }
    if (current === 1) {
      if (!userName.trim()) return 'Tu nombre es obligatorio'
      if (!email.trim()) return 'El email es obligatorio'
      if (password.length < 8) return 'La contraseña debe tener al menos 8 caracteres'
      if (password !== confirmPassword) return 'Las contraseñas no coinciden'
    }
    return null
  }

  function goNext() {
    const validation = validateStep(step)
    if (validation) {
      if (step === 0) setShowFiscalErrors(true)
      setError(validation)
      return
    }
    setError(null)
    const next = steps[Math.min(steps.length - 1, steps.indexOf(step) + 1)]
    if (step === ACCOUNT_STEP && !notificationEmail) setNotificationEmail(email)
    if (next === 2) {
      // Auto-generate the configuration when reaching "Qué buscás".
      if (!config && !generating) void runGeneration()
    }
    if (step === 2) {
      // Guarantee an editable config object before the validation step so the
      // user can add categories even if AI generation failed.
      if (!config) setConfig(EMPTY_CONFIG)
    }
    setStep(next)
  }

  function goBack() {
    setError(null)
    setStep(steps[Math.max(0, steps.indexOf(step) - 1)])
  }

  /** Skip the validation step, jumping straight to the final summary. */
  function skipValidation() {
    setError(null)
    setStep(LAST_STEP)
  }

  const finalExcludedKeywords = Array.from(
    new Set([...(config?.excludedKeywords ?? []), ...appliedExclusions])
  )

  function updateConfig<K extends keyof GeneratedCompanyConfig>(
    key: K,
    value: GeneratedCompanyConfig[K]
  ) {
    setConfig((prev) => (prev ? { ...prev, [key]: value } : prev))
  }

  function wizardCompanyInput() {
    return {
      companyName,
      legalName,
      rut,
      country,
      description: buildDescription(),
      capabilities: capabilitiesToList(capabilitiesText),
      minimumScore: config?.minimumScore ?? 7,
      lookbackDays: cadenceToLookbackDays(cadence),
      emailOnlyWhenRelevant,
      relevantKeywords: config?.relevantKeywords ?? [],
      excludedKeywords: finalExcludedKeywords,
      excludedProducts: config?.excludedProducts ?? [],
      rssFeeds: config?.rssFeeds ?? [],
      catalogArticleIds,
    }
  }

  /** Organization mode: create the company, make it active, go to its tablero. */
  async function handleCreateForOrganization(orgId: string) {
    setError(null)
    setLoading(true)
    try {
      const result = await createCompanyForOrganization(orgId, wizardCompanyInput(), validationItems)
      if (!result.ok) {
        setError(result.message)
        return
      }
      router.push('/tablero?nueva=1')
      router.refresh()
    } catch {
      setError('No se pudo agregar la empresa. Intentá nuevamente.')
    } finally {
      setLoading(false)
    }
  }

  async function handleSubmit() {
    if (organizationId) {
      await handleCreateForOrganization(organizationId)
      return
    }
    setError(null)
    setLoading(true)

    const result = await registerCompany({
      plan: planId === 'socio' || planId === 'empresa' ? planId : null,
      studioName: planId === 'socio' ? studioName : undefined,
      ...wizardCompanyInput(),
      userName,
      email,
      password,
      notificationEmail: notificationEmail || email,
      validationItems,
    })

    if (!result.success) {
      setLoading(false)
      setError(result.error ?? 'No se pudo crear la cuenta')
      return
    }

    const signInResult = await signIn('credentials', {
      email: email.trim().toLowerCase(),
      password,
      redirect: false,
    })

    setLoading(false)

    if (!signInResult || signInResult.error) {
      router.push('/login')
      return
    }

    router.push('/tablero?welcome=1')
    router.refresh()
  }

  return (
    <div
      className={
        isOrg
          ? 'flex justify-center'
          : 'flex min-h-screen items-center justify-center bg-[#0c1e3c] px-4 py-10'
      }
    >
      <div
        className={
          isOrg
            ? 'w-full max-w-lg rounded-xl border border-[#e0f2fe] bg-white p-8 shadow-sm'
            : 'w-full max-w-lg rounded-xl bg-white p-8 shadow-2xl'
        }
      >
        {props.mode === 'organization' ? (
          <h1 className="mb-6 text-center text-xl font-semibold text-[#0c1e3c]">{props.title}</h1>
        ) : (
        <div className="mb-6 text-center">
          <div className="flex items-center justify-center gap-2.5">
            <LogoMark size={32} />
            <span
              className="text-2xl font-semibold text-[#0c1e3c]"
              style={{ letterSpacing: '-0.5px' }}
            >
              cribal
            </span>
          </div>
          <p className="mt-2 text-sm text-[#64748b]">Creá tu cuenta</p>
          {planId && (
            <p className="mt-1 text-xs font-medium text-[#0e7490]">
              {planId === 'socio'
                ? REGISTER_COPY.socioPlanLine
                : registerPlanLine(getPlan(planId))}
            </p>
          )}
        </div>

        )}

        {/* Progress indicator */}
        <div className="mb-6 flex items-center justify-between">
          {steps.map((stepIndex, position) => (
            <div key={stepIndex} className="flex flex-1 flex-col items-center">
              <div
                className={`flex h-8 w-8 items-center justify-center rounded-full text-sm font-semibold ${
                  stepIndex <= step ? 'bg-[#06b6d4] text-white' : 'bg-[#cbd5e1] text-white'
                }`}
              >
                {position + 1}
              </div>
              <span className="mt-1 text-center text-xs text-[#6b7280]">{STEP_LABELS[stepIndex]}</span>
            </div>
          ))}
        </div>

        {step === 0 && (
          <div className="space-y-4">
            {planId === 'socio' && (
              <div>
                <label htmlFor="studio-name" className={labelClass}>
                  {REGISTER_COPY.studioNameLabel} *
                </label>
                <input
                  id="studio-name"
                  type="text"
                  required
                  value={studioName}
                  onChange={(e) => setStudioName(e.target.value)}
                  className={inputClass}
                />
                <p className="mt-1 text-xs text-[#6b7280]">{REGISTER_COPY.firstClientHint}</p>
              </div>
            )}
            <div>
              <label className={labelClass}>Nombre de la empresa *</label>
              <input
                type="text"
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                className={inputClass}
              />
            </div>
            <FiscalIdsFields
              legalName={legalName}
              rut={rut}
              required={country === 'Uruguay'}
              showErrors={showFiscalErrors}
              inputClass={inputClass}
              labelClass={labelClass}
              onChange={(field, value) => (field === 'rut' ? setRut(value) : setLegalName(value))}
            />
            <div>
              <label className={labelClass}>País *</label>
              <select
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                className={inputClass}
              >
                {COUNTRIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            {companyName.trim().length > 2 && country && (
              <div>
                <button
                  type="button"
                  onClick={handleLookup}
                  disabled={looking}
                  className="inline-flex items-center gap-2 rounded-lg border border-[#0c1e3c] bg-white px-3 py-2 text-sm font-medium text-[#0c1e3c] hover:bg-[#f0f9ff] disabled:opacity-60"
                >
                  {looking && (
                    <span className="h-4 w-4 animate-spin rounded-full border-2 border-[#0c1e3c] border-t-transparent" />
                  )}
                  {looking ? (
                    'Buscando…'
                  ) : (
                    <>
                      <i className="ti ti-search mr-1" aria-hidden />
                      Buscar información de la empresa
                    </>
                  )}
                </button>
                {lookupMessage && (
                  <p className="mt-2 flex items-center gap-1 text-xs text-[#6b7280]">
                    {lookupOk && <i className="ti ti-circle-check text-[#16a34a]" aria-hidden />}
                    {lookupMessage}</p>
                )}
              </div>
            )}

            <div>
              <label className={labelClass}>Descripción</label>
              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="¿A qué se dedica tu empresa?"
                className={inputClass}
                disabled={looking}
              />
            </div>
            <div>
              <label className={labelClass}>Productos, capacidades o servicios</label>
              <textarea
                rows={3}
                value={capabilitiesText}
                onChange={(e) => setCapabilitiesText(e.target.value)}
                placeholder="¿Qué productos, capacidades o servicios ofrece tu empresa?"
                className={inputClass}
                disabled={looking}
              />
            </div>
          </div>
        )}

        {step === 1 && (
          <div className="space-y-4">
            <div>
              <label className={labelClass}>Tu nombre *</label>
              <input
                type="text"
                value={userName}
                onChange={(e) => setUserName(e.target.value)}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Email *</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Contraseña * (mín. 8 caracteres)</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Confirmar contraseña *</label>
              <input
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
                className={inputClass}
              />
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-4">
            <h2 className="text-lg font-semibold text-[#0c1e3c]">Qué buscás en ARCE</h2>

            {generating && (
              <div className="flex items-center gap-3 rounded-lg bg-[#f0f9ff] px-4 py-4">
                <span className="h-5 w-5 animate-spin rounded-full border-2 border-[#0c1e3c] border-t-transparent" />
                <span className="text-sm text-[#0c1e3c]">
                  Analizando el perfil de tu empresa…
                </span>
              </div>
            )}

            {!generating && configError && (
              <div className="space-y-2 rounded-lg bg-amber-50 px-4 py-3">
                <p className="text-sm text-[#92400e]">{configError}</p>
                <button
                  type="button"
                  onClick={runGeneration}
                  className="rounded-lg border border-[#e0f2fe] bg-white px-3 py-1.5 text-sm font-medium text-[#0c1e3c] hover:bg-[#f0f9ff]"
                >
                  Generar configuración
                </button>
              </div>
            )}

            {!generating && config && (
              <div className="space-y-4">
                <div className="rounded-lg border border-[#e0f2fe] p-4">
                  <div className="mb-1 flex items-center justify-between">
                    <span className="text-sm font-semibold text-[#0c1e3c]">
                      Feeds RSS ({config.rssFeeds.length})
                    </span>
                  </div>
                  <ul className="space-y-0.5 text-sm text-[#334155]">
                    {config.rssFeeds.map((feed) => (
                      <li key={feed}>• {feedToLabel(feed)}</li>
                    ))}
                  </ul>
                </div>

                <div className="rounded-lg border border-[#e0f2fe] p-4">
                  <span className="text-sm font-semibold text-[#0c1e3c]">
                    Keywords relevantes ({config.relevantKeywords.length})
                  </span>
                  <p className="mt-1 text-sm text-[#334155]">
                    {config.relevantKeywords.join(' · ') || '—'}
                  </p>
                </div>

                <div className="rounded-lg border border-[#e0f2fe] p-4">
                  <span className="text-sm font-semibold text-[#0c1e3c]">
                    Keywords excluidos ({config.excludedKeywords.length})
                  </span>
                  <p className="mt-1 text-sm text-[#334155]">
                    {config.excludedKeywords.join(' · ') || '—'}
                  </p>
                </div>

                <div className="rounded-lg border border-[#e0f2fe] p-4 text-sm text-[#0c1e3c]">
                  Puntaje mínimo: <span className="font-semibold">{config.minimumScore}</span>
                </div>

                {config.reasoning && (
                  <div className="flex items-start gap-1.5 rounded-lg border border-blue-100 bg-blue-50 p-4 text-sm text-[#0c1e3c]">
                    <i className="ti ti-bulb mt-0.5 shrink-0" aria-hidden />
                    <span>{config.reasoning}</span>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setEditing((v) => !v)}
                  className="text-sm font-medium text-[#0e7490] hover:underline"
                >
                  {editing ? 'Ocultar ajustes' : 'Ajustar configuración'}
                </button>

                {editing && (
                  <div className="space-y-4 rounded-lg border border-[#e0f2fe] bg-[#f0f9ff] p-4">
                    <div>
                      <label className={labelClass}>Feeds RSS</label>
                      <TagInput
                        values={config.rssFeeds}
                        onChange={(v) => updateConfig('rssFeeds', v)}
                        placeholder="URL de feed y Enter"
                        inputType="url"
                      />
                    </div>
                    <div>
                      <label className={labelClass}>Keywords relevantes</label>
                      <TagInput
                        values={config.relevantKeywords}
                        onChange={(v) => updateConfig('relevantKeywords', v)}
                        placeholder="Agregar keyword y Enter"
                      />
                    </div>
                    <div>
                      <label className={labelClass}>Keywords excluidos</label>
                      <TagInput
                        values={config.excludedKeywords}
                        onChange={(v) => updateConfig('excludedKeywords', v)}
                        placeholder="Agregar keyword y Enter"
                      />
                    </div>
                    <div>
                      <label className={labelClass}>Productos excluidos</label>
                      <TagInput
                        values={config.excludedProducts}
                        onChange={(v) => updateConfig('excludedProducts', v)}
                        placeholder="Agregar producto y Enter"
                      />
                    </div>
                    <div>
                      <label className={labelClass}>Puntaje mínimo: {config.minimumScore}</label>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            updateConfig('minimumScore', Math.max(5, config.minimumScore - 1))
                          }
                          className="h-8 w-8 rounded-lg border border-[#e0f2fe] bg-white text-[#0c1e3c]"
                        >
                          −
                        </button>
                        <span className="w-8 text-center text-sm font-semibold">
                          {config.minimumScore}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            updateConfig('minimumScore', Math.min(10, config.minimumScore + 1))
                          }
                          className="h-8 w-8 rounded-lg border border-[#e0f2fe] bg-white text-[#0c1e3c]"
                        >
                          +
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {!isOrg && (
              <div>
                <label className={labelClass}>Email de notificación</label>
                <input
                  type="email"
                  value={notificationEmail}
                  onChange={(e) => setNotificationEmail(e.target.value)}
                  placeholder={email}
                  className={inputClass}
                />
              </div>
            )}
            <p className="text-xs text-[#6b7280]">
              {isOrg
                ? 'Las alertas van a tu email; podés cambiarlo y ajustar más detalles después.'
                : 'Podés configurar más detalles después de registrarte.'}
            </p>
          </div>
        )}

        {step === 3 && (
          <ValidationStep
            companyName={companyName}
            description={buildDescription()}
            capabilities={capabilitiesToList(capabilitiesText)}
            relevantKeywords={config?.relevantKeywords ?? []}
            feeds={config?.rssFeeds ?? []}
            generating={generating}
            onFeedsChange={(feeds) => {
              setConfig((prev) => (prev ? { ...prev, rssFeeds: feeds } : { ...EMPTY_CONFIG, rssFeeds: feeds }))
            }}
            onKeywordsChange={(keywords) => {
              setConfig((prev) =>
                prev
                  ? { ...prev, relevantKeywords: keywords }
                  : { ...EMPTY_CONFIG, relevantKeywords: keywords }
              )
            }}
            catalogArticleIds={catalogArticleIds}
            onCatalogArticleIdsChange={setCatalogArticleIds}
            appliedExclusions={appliedExclusions}
            onAppliedExclusionsChange={setAppliedExclusions}
            onValidatedItemsChange={setValidationItems}
            ai={ai}
          />
        )}

        {step === 4 && (
          <div className="space-y-4">
            <h2 className="text-lg font-semibold text-[#0c1e3c]">Resumen de tu configuración</h2>

            <div className="space-y-3 rounded-lg border border-[#e0f2fe] p-4 text-sm">
              <div>
                <span className="font-semibold text-[#0c1e3c]">
                  Categorías ({config?.rssFeeds.length ?? 0}):
                </span>{' '}
                <span className="text-[#334155]">
                  {config && config.rssFeeds.length > 0
                    ? config.rssFeeds.map((f) => feedToLabel(f)).join(', ')
                    : '—'}
                </span>
              </div>
              <div>
                <span className="font-semibold text-[#0c1e3c]">
                  Keywords excluidos ({finalExcludedKeywords.length}):
                </span>{' '}
                <span className="text-[#334155]">
                  {finalExcludedKeywords.length > 0 ? finalExcludedKeywords.join(', ') : '—'}
                </span>
              </div>
              <div>
                <span className="font-semibold text-[#0c1e3c]">Puntaje mínimo:</span>{' '}
                <span className="text-[#334155]">{config?.minimumScore ?? 7}</span>
              </div>
            </div>

            <div className="space-y-2">
              <label className={labelClass}>¿Cada cuánto querés que revisemos ARCE?</label>
              <select
                value={cadence}
                onChange={(e) => setCadence(e.target.value as CadenceValue)}
                className={inputClass}
              >
                {CADENCE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2">
              <label className={labelClass}>Notificaciones por email</label>
              <div className="space-y-2">
                <label className="flex cursor-pointer items-start gap-2 text-sm text-[#0c1e3c]">
                  <input
                    type="radio"
                    name="emailOnlyWhenRelevant"
                    checked={emailOnlyWhenRelevant}
                    onChange={() => setEmailOnlyWhenRelevant(true)}
                    className="mt-0.5 h-4 w-4"
                  />
                  Enviar solo cuando hay algo urgente (relevantes nuevos, cierres en 2 días hábiles o
                  resultados)
                </label>
                <label className="flex cursor-pointer items-start gap-2 text-sm text-[#0c1e3c]">
                  <input
                    type="radio"
                    name="emailOnlyWhenRelevant"
                    checked={!emailOnlyWhenRelevant}
                    onChange={() => setEmailOnlyWhenRelevant(false)}
                    className="mt-0.5 h-4 w-4"
                  />
                  Enviar el resumen diario aunque no haya nada urgente (relevantes nuevos, cierres en 2
                  días hábiles o resultados)
                </label>
              </div>
            </div>
          </div>
        )}

        {error && (
          <p className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-[#dc2626]">{error}</p>
        )}

        <div className="mt-6 flex gap-3">
          {step > 0 && (
            <button
              type="button"
              onClick={goBack}
              disabled={loading}
              className="flex-1 rounded-lg border border-[#e0f2fe] py-2.5 text-sm font-medium text-[#0c1e3c] hover:bg-[#f0f9ff] disabled:opacity-60"
            >
              {step === LAST_STEP ? '← Volver a ajustar' : 'Atrás'}
            </button>
          )}
          {step < LAST_STEP ? (
            <button
              type="button"
              onClick={goNext}
              className="flex-1 rounded-lg bg-[#06b6d4] py-2.5 text-sm font-medium text-white hover:bg-[#0891b2]"
            >
              {step === 3 ? 'Continuar →' : 'Siguiente'}
            </button>
          ) : (
            <button
              type="button"
              onClick={handleSubmit}
              disabled={loading || generating}
              className="flex-1 rounded-lg bg-[#06b6d4] py-2.5 text-sm font-medium text-white hover:bg-[#0891b2] disabled:opacity-60"
            >
              {isOrg
                ? loading
                  ? 'Agregando…'
                  : '✓ Agregar empresa'
                : loading
                  ? 'Creando cuenta…'
                  : '✓ Crear cuenta'}
            </button>
          )}
        </div>

        {step === 3 && (
          <button
            type="button"
            onClick={skipValidation}
            className="mt-3 block w-full text-center text-sm text-[#6b7280] hover:text-[#0c1e3c] hover:underline"
          >
            Omitir este paso →
          </button>
        )}

        {!isOrg && (
          <p className="mt-6 text-center text-sm text-[#6b7280]">
            ¿Ya tenés cuenta?{' '}
            <Link href="/login" className="font-medium text-[#0e7490] hover:underline">
              Iniciar sesión
            </Link>
          </p>
        )}
      </div>
    </div>
  )
}
