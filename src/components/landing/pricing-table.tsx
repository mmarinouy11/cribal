'use client'

import { useState } from 'react'
import Link from 'next/link'
import { cn } from '@/lib/cn'
import { buttonClass } from '@/components/ui/button-styles'
import { track } from '@/lib/track'
import {
  PLANS,
  PRICING_COPY,
  planCompaniesLine,
  planAnnualSavings,
  planPriceDisplay,
  pricingHeadline,
  type Plan,
  type Audience,
  type BillingPeriod,
} from '@/content/landing/pricing'
import type { Persona } from '@/content/landing/persona'

type Period = BillingPeriod

function ctaEvent(plan: Plan): string {
  return plan.audience === 'empresa' ? 'cta_company_click' : 'cta_partner_click'
}

function PlanCard({ plan, period, persona, launchPrice }: { plan: Plan; period: Period; persona?: Persona; launchPrice: boolean }) {
  const price = planPriceDisplay(plan, period, launchPrice)
  const savings = period === 'annual' ? planAnnualSavings(plan, launchPrice) : null
  return (
    <div
      className={cn(
        'flex flex-col rounded-2xl border bg-white p-5 shadow-sm',
        plan.highlight ? 'border-[#06b6d4] ring-1 ring-[#06b6d4]' : 'border-[#e0f2fe]'
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-lg font-semibold text-[#0c1e3c]">{plan.name}</h3>
        <div className="flex flex-wrap justify-end gap-1">
          {savings && (
            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">{savings.badge}</span>
          )}
          {plan.highlight && (
            <span className="rounded-full bg-[#e0f2fe] px-2 py-0.5 text-[11px] font-medium text-[#0e7490]">
              {PRICING_COPY.highlightLabel}
            </span>
          )}
        </div>
      </div>
      <p className="mt-1 text-sm text-[#64748b]">{plan.tagline}</p>

      <div className="mt-4">
        <div className="text-2xl font-bold text-[#0c1e3c]">{price.main}</div>
        {price.sub && <div className="mt-0.5 text-xs text-[#94a3b8]">{price.sub}</div>}
        {savings && <div className="mt-1 text-xs font-medium text-emerald-700">{savings.line}</div>}
      </div>

      <dl className="mt-3 space-y-1 text-sm text-[#475569]">
        <div className="flex gap-2">
          <dt className="text-[#94a3b8]">Empresas:</dt>
          <dd>{planCompaniesLine(plan, period)}</dd>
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
          onClick={() => track(ctaEvent(plan), { plan: plan.id, persona })}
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

export function PricingTable({
  audience = 'all',
  persona,
  launchPrice = false,
}: {
  audience?: Audience | 'all'
  /** Home page variant, reported with the CTA events. */
  persona?: Persona
  /** BILLING_LAUNCH_PRICE, read by the server page (the same switch /plan uses). */
  launchPrice?: boolean
}) {
  const [period, setPeriod] = useState<Period>('annual')
  const plans = audience === 'all' ? PLANS : PLANS.filter((p) => p.audience === audience)

  return (
    <div>
      <div className="flex flex-col items-center gap-3 text-center">
        {launchPrice && (
          <span className="rounded-full bg-[#fef3c7] px-3 py-1 text-xs font-medium text-[#92400e]">
            {PRICING_COPY.foundersBadge}
          </span>
        )}
        <p className="text-balance text-lg font-medium text-[#0c1e3c]">{pricingHeadline(launchPrice)}</p>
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
          <PlanCard key={plan.id} plan={plan} period={period} persona={persona} launchPrice={launchPrice} />
        ))}
      </div>

      <p className="mt-6 text-center text-xs text-[#94a3b8]">{PRICING_COPY.footnote}</p>
    </div>
  )
}
