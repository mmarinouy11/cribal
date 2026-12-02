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
import { SOCIOS_PAGE, socioFaq } from '@/content/landing/copy'

export const metadata: Metadata = {
  title: 'Cribal para estudios y consultores — licitaciones de todos tus clientes',
  description:
    'Gestioná las licitaciones de ARCE de todos tus clientes en un tablero, con alertas y un informe mensual con tu marca. Gratis hasta 2 clientes.',
  alternates: { canonical: '/socios' },
  openGraph: {
    type: 'website',
    locale: 'es_UY',
    siteName: 'Cribal',
    title: 'Cribal para estudios y consultores',
    description:
      'Todas las licitaciones de todos tus clientes en un tablero, con informe mensual con tu marca.',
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
          primary={{ label: 'Empezá gratis con 2 clientes', href: '/register?plan=socio-inicial' }}
          secondary={{ label: 'Ver precios', href: '/precios' }}
          primaryEvent="cta_partner_click"
        />
        <SocioSteps />
        <Differentiators />
        <Section labelledBy="precios-socios" className="bg-white">
          <SectionHeading id="precios-socios">Planes para socios</SectionHeading>
          <div className="mt-8">
            <PricingTable audience="socio" />
          </div>
        </Section>
        <Faq items={socioFaq()} />
        <CamaraSection />
      </main>
      <LandingFooter />
    </div>
  )
}
