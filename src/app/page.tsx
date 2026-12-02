import type { Metadata } from 'next'
import { LandingHeader } from '@/components/landing/landing-header'
import { LandingAnalytics } from '@/components/landing/analytics'
import {
  Hero,
  ProblemFacts,
  SocioSteps,
  Differentiators,
  EmpresaBlock,
  TrustSection,
  Faq,
  FinalCta,
  CamaraSection,
  LandingFooter,
  Section,
  SectionHeading,
} from '@/components/landing/sections'
import { PricingTable } from '@/components/landing/pricing-table'
import { NewsletterSection } from '@/components/landing/newsletter-section'
import { LandingJsonLd } from '@/components/landing/json-ld'
import { homeFaq } from '@/content/landing/copy'

export const metadata: Metadata = {
  title: 'Cribal — Licitaciones del Estado para estudios, consultores y empresas',
  description:
    'Gestioná las licitaciones de ARCE de todos tus clientes en un tablero. Alertas, nichos y precios de referencia. Gratis hasta 2 clientes.',
  alternates: { canonical: '/' },
  openGraph: {
    type: 'website',
    locale: 'es_UY',
    siteName: 'Cribal',
    title: 'Cribal — Licitaciones del Estado para estudios, consultores y empresas',
    description:
      'Gestioná las licitaciones de ARCE de todos tus clientes en un tablero. Alertas, nichos y precios de referencia. Gratis hasta 2 clientes.',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Cribal — Licitaciones del Estado para estudios, consultores y empresas',
    description:
      'Gestioná las licitaciones de ARCE de todos tus clientes en un tablero. Gratis hasta 2 clientes.',
  },
}

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-[#f0f9ff] text-[#475569]">
      <LandingJsonLd />
      <LandingAnalytics />
      <LandingHeader />
      <main>
        <Hero />
        <ProblemFacts />
        <SocioSteps />
        <Differentiators />
        <EmpresaBlock />

        <Section labelledBy="precios" className="bg-white">
          <SectionHeading id="precios">Precios</SectionHeading>
          <div className="mt-8">
            <PricingTable />
          </div>
        </Section>

        <Section labelledBy="boletin">
          <NewsletterSection />
        </Section>

        <TrustSection />
        <Faq items={homeFaq()} />
        <FinalCta />
        <CamaraSection />
      </main>
      <LandingFooter />
    </div>
  )
}
