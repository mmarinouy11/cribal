import type { Metadata } from 'next'
import { LandingHeader } from '@/components/landing/landing-header'
import { LandingAnalytics } from '@/components/landing/analytics'
import { LandingJsonLd } from '@/components/landing/json-ld'
import {
  PageHero,
  Differentiators,
  Faq,
  FinalCta,
  LandingFooter,
  Section,
  SectionHeading,
} from '@/components/landing/sections'
import { PricingTable } from '@/components/landing/pricing-table'
import { billingConfig } from '@/lib/billing/config'
import { EMPRESAS_PAGE, ivaFaq } from '@/content/landing/copy'

export const metadata: Metadata = {
  title: 'Cribal para empresas — licitaciones del Estado sin revisar ARCE a mano',
  description:
    'Solo los llamados relevantes para tu empresa, nichos que otros no ven y precios de referencia. Plan Empresa: USD 29 + IVA/mes. Probá 14 días gratis, sin tarjeta.',
  alternates: { canonical: '/empresas' },
  openGraph: {
    type: 'website',
    locale: 'es_UY',
    siteName: 'Cribal',
    title: 'Cribal para empresas',
    description: 'Solo lo relevante, nichos que otros no ven y precios de referencia.',
  },
}

export default function EmpresasPage() {
  return (
    <div className="min-h-screen bg-[#f0f9ff] text-[#475569]">
      <LandingJsonLd />
      <LandingAnalytics />
      <LandingHeader />
      <main>
        <PageHero
          title={EMPRESAS_PAGE.title}
          pain={EMPRESAS_PAGE.pain}
          promise={EMPRESAS_PAGE.promise}
          primary={{ label: 'Probá 14 días gratis', href: '/register?plan=empresa' }}
          secondary={{ label: 'Ver precios', href: '/precios' }}
          primaryEvent="cta_company_click"
        />
        <Differentiators />
        <Section labelledBy="precios-empresa" className="bg-white">
          <SectionHeading id="precios-empresa">Plan Empresa</SectionHeading>
          <div className="mt-8">
            <PricingTable audience="empresa" launchPrice={billingConfig().launchPrice} />
          </div>
        </Section>
        <Faq items={ivaFaq()} />
        <FinalCta />
      </main>
      <LandingFooter />
    </div>
  )
}
