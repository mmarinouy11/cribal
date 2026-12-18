'use client'

import { useState, useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { Toast } from '@/components/ui/toast'
import { cn } from '@/lib/cn'
import { changePlan, subscribeToPlan } from '@/lib/actions/billing'

export interface PeriodOption {
  period: 'MONTHLY' | 'ANNUAL'
  label: string
  /** "USD 35,38 por mes (USD 29,00 + IVA)". */
  amountLabel: string
  note: string | null
  /** PAG1.2: the peso amount with today's BCU rate ("Hoy se cobran $X (…)"). */
  chargeNote?: string | null
  /** PAG1.3, annual: "Equivale a USD X/mes · ahorrás USD Y por año (N meses gratis)". */
  savingsNote?: string | null
  /** PAG1.3, annual: "Ahorrás ~17%". */
  badge?: string | null
  /** "Precio de lanzamiento" when the annual launch price applies. */
  launchLabel?: string | null
}

/** "Suscribirme": pick the period, see the amount with VAT, go to Mercado Pago. */
export function SubscribeForm({
  organizationId,
  planLabel,
  options,
  startNote,
  submitLabel = 'Suscribirme',
  mode = 'subscribe',
}: {
  organizationId: string
  planLabel: string
  options: PeriodOption[]
  /** When the first charge happens. */
  startNote: string
  submitLabel?: string
  /** "change": a plan / period change of a live subscription. */
  mode?: 'subscribe' | 'change'
}) {
  const [period, setPeriod] = useState<PeriodOption['period']>(options[0]?.period ?? 'MONTHLY')
  const [error, setError] = useState<string | null>(null)
  const selected = options.find((o) => o.period === period)
  const [isPending, startTransition] = useTransition()

  function submit() {
    setError(null)
    startTransition(async () => {
      const result = await (mode === 'change' ? changePlan : subscribeToPlan)(organizationId, period)
      if (!result.ok) {
        setError(result.message)
        return
      }
      window.location.assign(result.data.checkoutUrl)
    })
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-[#475569]">
        Plan <span className="font-semibold text-[#0c1e3c]">{planLabel}</span>. Elegí cómo querés pagar:
      </p>
      <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Período">
        {options.map((option) => (
          <button
            key={option.period}
            type="button"
            role="radio"
            aria-checked={period === option.period}
            onClick={() => setPeriod(option.period)}
            className={cn(
              'rounded-xl border px-4 py-3 text-left transition',
              period === option.period ? 'border-[#0e7490] bg-[#ecfeff] ring-1 ring-[#0e7490]' : 'border-[#e2e8f0] bg-white hover:border-[#94a3b8]'
            )}
          >
            <span className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-[#0c1e3c]">
              {option.label}
              {option.badge && (
                <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">{option.badge}</span>
              )}
              {option.launchLabel && (
                <span className="rounded-full bg-[#fef3c7] px-2 py-0.5 text-[11px] font-medium text-[#92400e]">{option.launchLabel}</span>
              )}
            </span>
            <span className="mt-1 block text-sm text-[#0c1e3c]">{option.amountLabel}</span>
            {option.savingsNote && <span className="mt-1 block text-xs font-medium text-emerald-700">{option.savingsNote}</span>}
            {option.note && <span className="mt-1 block text-xs text-[#64748b]">{option.note}</span>}
          </button>
        ))}
      </div>
      {selected?.chargeNote && <p className="text-sm text-[#0c1e3c]">{selected.chargeNote}</p>}
      <p className="text-xs text-[#64748b]">{startNote}</p>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={submit} disabled={isPending}>
          {isPending ? 'Conectando con Mercado Pago…' : submitLabel}
        </Button>
        <span className="text-xs text-[#64748b]">
          Pagás en Mercado Pago: Cribal nunca ve los datos de tu tarjeta.
        </span>
      </div>
      {error && <Toast message={error} type="error" onClose={() => setError(null)} duration={6000} />}
    </div>
  )
}
