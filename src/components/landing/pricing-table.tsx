'use client'

import { useState } from 'react'
import Link from 'next/link'
import { cn } from '@/lib/cn'
import { buttonClass } from '@/components/ui/button-styles'
import { track } from '@/lib/track'
import {
  PLANS,
  PRICING_COPY,
  planPriceLabel,
  formatUsd,
  monthlyEquivalent,
  type Plan,
  type Audience,
} from '@/content/landing/pricing'

type Period = 'monthly' | 'annual'

function ctaEvent(plan: Plan): string {
  return plan.audience === 'empresa' ? 'cta_company_click' : 'cta_partner_click'
}

/** Secondary price line (annual equivalent / base price), when useful. */
function subPrice(plan: Plan, period: Period): string | null {
  if (period === 'annual' && plan.launchAnnualUsd) {
    return `≈ USD ${formatUsd(monthlyEquivalent(plan.launchAnnualUsd), { decimals: 2 })}/mes`
  }
  if (period === 'annual' && plan.annualUsd) {
    return `≈ USD ${formatUsd(monthlyEquivalent(plan.annualUsd), { decimals: 2 })}/mes`
  }
  return null
}

function PlanCard({ plan, period }: { plan: Plan; period: Period }) {
  return (
    <div
      className={cn(
        'flex flex-col rounded-2xl border bg-white p-5 shadow-sm',
        plan.highlight ? 'border-[#06b6d4] ring-1 ring-[#06b6d4]' : 'border-[#e0f2fe]'
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-lg font-semibold text-[#0c1e3c]">{plan.name}</h3>
        {plan.highlight && (
          <span className="rounded-full bg-[#e0f2fe] px-2 py-0.5 text-[11px] font-medium text-[#0e7490]">
            Recomendado
          </span>
        )}
      </div>
      <p className="mt-1 text-sm text-[#64748b]">{plan.tagline}</p>

      <div className="mt-4">
        <div className="text-2xl font-bold text-[#0c1e3c]">{planPriceLabel(plan, period)}</div>
        {subPrice(plan, period) && (
          <div className="mt-0.5 text-xs text-[#94a3b8]">{subPrice(plan, period)}</div>
        )}
      </div>

      <dl className="mt-3 space-y-1 text-sm text-[#475569]">
        <div className="flex gap-2">
          <dt className="text-[#94a3b8]">Empresas:</dt>
          <dd>{plan.empresas}</dd>
        </div>
        <div className="flex gap-2">
          <dt className="text-[#94a3b8]">Usuarios:</dt>
          <dd>{plan.usuarios}</dd>
        </div>
      </dl>
      {plan.trialNote && (
        <p className="mt-2 text-xs font-medium text-[#0e7490]">{plan.trialNote}</p>
      )}

      <ul className="mt-3 space-y-1.5 text-sm text-[#475569]">
        {plan.features.map((f) => (
          <li key={f} className="flex items-start gap-2">
            <i className="ti ti-check mt-0.5 text-[#06b6d4]" aria-hidden />
            <span>{f}</span>
          </li>
        ))}
      </ul>

      <div className="mt-5 pt-1">
        <Link
          href={plan.cta.href}
          onClick={() => track(ctaEvent(plan), { plan: plan.id })}
          className={cn(
            plan.highlight ? buttonClass('primary', 'md') : buttonClass('secondary', 'md'),
            'w-full'
          )}
        >
          {plan.cta.label}
        </Link>
        {plan.ctaNote && <p className="mt-2 text-xs text-[#94a3b8]">{plan.ctaNote}</p>}
      </div>
    </div>
  )
}

export function PricingTable({ audience = 'all' }: { audience?: Audience | 'all' }) {
  const [period, setPeriod] = useState<Period>('annual')
  const plans = audience === 'all' ? PLANS : PLANS.filter((p) => p.audience === audience)

  return (
    <div>
      <div className="flex flex-col items-center gap-3 text-center">
        <span className="rounded-full bg-[#fef3c7] px-3 py-1 text-xs font-medium text-[#92400e]">
          {PRICING_COPY.foundersBadge}
        </span>
        <p className="text-balance text-lg font-medium text-[#0c1e3c]">{PRICING_COPY.headline}</p>
        <div
          className="inline-flex rounded-full border border-[#e0f2fe] bg-white p-1 text-sm"
          role="group"
          aria-label="Período de facturación"
        >
          {(['monthly', 'annual'] as Period[]).map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={period === p}
              onClick={() => setPeriod(p)}
              className={cn(
                'rounded-full px-4 py-1.5 font-medium transition-colors',
                period === p ? 'bg-[#0c1e3c] text-white' : 'text-[#475569] hover:text-[#0c1e3c]'
              )}
            >
              {p === 'monthly' ? PRICING_COPY.toggleMonthly : PRICING_COPY.toggleAnnual}
            </button>
          ))}
        </div>
      </div>

      <div
        className={cn(
          'mt-8 grid gap-4',
          plans.length >= 4
            ? 'sm:grid-cols-2 xl:grid-cols-4'
            : plans.length === 1
              ? 'mx-auto max-w-sm'
              : plans.length === 2
                ? 'mx-auto max-w-3xl sm:grid-cols-2'
                : 'sm:grid-cols-2 lg:grid-cols-3'
        )}
      >
        {plans.map((plan) => (
          <PlanCard key={plan.id} plan={plan} period={period} />
        ))}
      </div>

      <p className="mt-6 text-center text-xs text-[#94a3b8]">{PRICING_COPY.footnote}</p>
    </div>
  )
}
