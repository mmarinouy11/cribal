'use client'

import { useState, useTransition } from 'react'
import { cn } from '@/lib/cn'
import { buttonClass } from '@/components/ui/button-styles'
import { track } from '@/lib/track'
import { useUtm } from '@/components/landing/use-utm'
import { ARCE_FAMILIES } from '@/lib/arce/catalog'
import { submitNewsletterLead } from '@/lib/actions/leads'
import { NEWSLETTER } from '@/content/landing/copy'
import { ConsentLabel } from '@/components/landing/consent-label'

const RUBROS = Object.values(ARCE_FAMILIES).map((f) => f.name)

const inputClass =
  'w-full rounded-lg border border-[#e0f2fe] bg-white px-3 py-2 text-sm text-[#0c1e3c] outline-none focus:border-[#06b6d4] focus:ring-1 focus:ring-[#06b6d4]'

export function NewsletterSection() {
  const utm = useUtm()
  const [email, setEmail] = useState('')
  const [rubro, setRubro] = useState('')
  const [consent, setConsent] = useState(false)
  const [website, setWebsite] = useState('') // honeypot
  const [status, setStatus] = useState<'idle' | 'ok' | 'error'>('idle')
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    track('nichos_newsletter_submit')
    startTransition(async () => {
      const res = await submitNewsletterLead({ email, rubro: rubro || undefined, consent, website, ...utm })
      if (res.ok) {
        setStatus('ok')
      } else {
        setStatus('error')
        setError(res.error ?? 'No pudimos guardar tu suscripción.')
      }
    })
  }

  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div>
        <h2 className="text-2xl font-semibold text-[#0c1e3c]">{NEWSLETTER.heading}</h2>
        <p className="mt-2 text-[#475569]">{NEWSLETTER.subheading}</p>

        {status === 'ok' ? (
          <p className="mt-4 rounded-lg border border-[#a7f3d0] bg-[#ecfdf5] px-4 py-3 text-sm text-[#065f46]">
            {NEWSLETTER.success}
          </p>
        ) : (
          <form onSubmit={onSubmit} className="mt-4 space-y-3" noValidate>
            <div>
              <label htmlFor="nl-email" className="mb-1 block text-sm font-medium text-[#0c1e3c]">
                {NEWSLETTER.emailLabel}
              </label>
              <input
                id="nl-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={NEWSLETTER.emailPlaceholder}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="nl-rubro" className="mb-1 block text-sm font-medium text-[#0c1e3c]">
                {NEWSLETTER.rubroLabel}
              </label>
              <select
                id="nl-rubro"
                value={rubro}
                onChange={(e) => setRubro(e.target.value)}
                className={inputClass}
              >
                <option value="">{NEWSLETTER.rubroPlaceholder}</option>
                {RUBROS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>

            {/* Honeypot — hidden from users, visible to bots. */}
            <input
              type="text"
              tabIndex={-1}
              autoComplete="off"
              aria-hidden
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
              className="hidden"
            />

            <label className="flex items-start gap-2 text-xs text-[#475569]">
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-[#cbd5e1] text-[#06b6d4] focus:ring-[#06b6d4]"
              />
              <ConsentLabel />
            </label>

            {error && <p className="text-sm text-[#dc2626]">{error}</p>}

            <button type="submit" disabled={isPending} className={cn(buttonClass('primary', 'md'))}>
              {isPending ? 'Enviando…' : NEWSLETTER.submit}
            </button>
          </form>
        )}
      </div>

      <div className="rounded-2xl border border-[#e0f2fe] bg-white p-5 shadow-sm">
        <div className="text-xs font-semibold uppercase tracking-[0.4px] text-[#94a3b8]">
          {NEWSLETTER.sampleLabel}
        </div>
        <ul className="mt-3 space-y-3">
          {NEWSLETTER.sampleItems.map((item) => (
            <li key={item} className="flex items-start gap-2 text-sm text-[#334155]">
              <i className="ti ti-bulb mt-0.5 text-[#06b6d4]" aria-hidden />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
