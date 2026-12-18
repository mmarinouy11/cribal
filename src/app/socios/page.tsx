import type { Metadata } from 'next'
import { LandingHeader } from '@/components/landing/landing-header'
import { LandingAnalytics } from '@/components/landing/analytics'
import { LandingJsonLd } from '@/components/landing/json-ld'
import {
  PageHero,
  SocioSteps,
  Differentiators,
  Faq,
  CamaraSection,
  LandingFooter,
  Section,
  SectionHeading,
} from '@/components/landing/sections'
import { PricingTable } from '@/components/landing/pricing-table'
import { billingConfig } from '@/lib/billing/config'
import { SEO, SOCIO_TRIAL_CTA, SOCIOS_PAGE, socioFaq } from '@/content/landing/copy'

export const metadata: Metadata = {
  title: SEO.socios.title,
  description: SEO.socios.description,
  alternates: { canonical: '/socios' },
  openGraph: {
    type: 'website',
    locale: 'es_UY',
    siteName: 'Cribal',
    title: SEO.socios.ogTitle,
    description: SEO.socios.ogDescription,
  },
  twitter: {
    card: 'summary_large_image',
    title: SEO.socios.ogTitle,
    description: SEO.socios.ogDescription,
  },
}

export default function SociosPage() {
  return (
    <div className="min-h-screen bg-[#f0f9ff] text-[#475569]">
      <LandingJsonLd />
      <LandingAnalytics />
      <LandingHeader />
      <main>
        <PageHero
          title={SOCIOS_PAGE.title}
          pain={SOCIOS_PAGE.pain}
          promise={SOCIOS_PAGE.promise}
          primary={SOCIO_TRIAL_CTA}
          secondary={{ label: 'Ver precios', href: '/precios' }}
          primaryEvent="cta_partner_click"
        />
        <SocioSteps />
        <Differentiators />
        <Section labelledBy="precios-socios" className="bg-white">
          <SectionHeading id="precios-socios">Planes para socios</SectionHeading>
          <div className="mt-8">
            <PricingTable audience="socio" launchPrice={billingConfig().launchPrice} />
          </div>
        </Section>
        <Faq items={socioFaq()} />
        <CamaraSection />
      </main>
      <LandingFooter />
    </div>
  )
}
