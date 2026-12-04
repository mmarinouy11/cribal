'use client'

import { useState, useTransition } from 'react'
import { cn } from '@/lib/cn'
import { buttonClass } from '@/components/ui/button-styles'
import { track } from '@/lib/track'
import { useUtm } from '@/components/landing/use-utm'
import { submitContactLead } from '@/lib/actions/leads'
import { CONTACT_FORM } from '@/content/landing/copy'
import { ConsentLabel } from '@/components/landing/consent-label'

const inputClass =
  'w-full rounded-lg border border-[#e0f2fe] bg-white px-3 py-2 text-sm text-[#0c1e3c] outline-none focus:border-[#06b6d4] focus:ring-1 focus:ring-[#06b6d4]'

/** Contact form shared by the cámara block, Socio Red and /precios#contacto. */
export function ContactForm({ interestPlan }: { interestPlan?: string }) {
  const utm = useUtm()
  const [name, setName] = useState('')
  const [organization, setOrganization] = useState('')
  const [email, setEmail] = useState('')
  const [message, setMessage] = useState('')
  const [consent, setConsent] = useState(false)
  const [website, setWebsite] = useState('') // honeypot
  const [status, setStatus] = useState<'idle' | 'ok'>('idle')
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    track('contact_submit', { interestPlan: interestPlan ?? 'general' })
    startTransition(async () => {
      const res = await submitContactLead({
        name,
        organization: organization || undefined,
        email,
        message: message || undefined,
        interestPlan,
        consent,
        website,
        ...utm,
      })
      if (res.ok) setStatus('ok')
      else setError(res.error ?? 'No pudimos enviar tu mensaje.')
    })
  }

  if (status === 'ok') {
    return (
      <p className="rounded-lg border border-[#a7f3d0] bg-[#ecfdf5] px-4 py-3 text-sm text-[#065f46]">
        {CONTACT_FORM.success}
      </p>
    )
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3" noValidate>
      <div>
        <label htmlFor="cf-name" className="mb-1 block text-sm font-medium text-[#0c1e3c]">
          {CONTACT_FORM.nameLabel}
        </label>
        <input id="cf-name" type="text" required value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
      </div>
      <div>
        <label htmlFor="cf-org" className="mb-1 block text-sm font-medium text-[#0c1e3c]">
          {CONTACT_FORM.organizationLabel}
        </label>
        <input id="cf-org" type="text" value={organization} onChange={(e) => setOrganization(e.target.value)} className={inputClass} />
      </div>
      <div>
        <label htmlFor="cf-email" className="mb-1 block text-sm font-medium text-[#0c1e3c]">
          {CONTACT_FORM.emailLabel}
        </label>
        <input id="cf-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass} />
      </div>
      <div>
        <label htmlFor="cf-message" className="mb-1 block text-sm font-medium text-[#0c1e3c]">
          {CONTACT_FORM.messageLabel}
        </label>
        <textarea id="cf-message" rows={4} value={message} onChange={(e) => setMessage(e.target.value)} className={inputClass} />
      </div>

      {/* Honeypot */}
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
        {isPending ? 'Enviando…' : CONTACT_FORM.submit}
      </button>
    </form>
  )
}
