import type { Metadata } from 'next'
import { LandingHeader } from '@/components/landing/landing-header'
import { LandingAnalytics } from '@/components/landing/analytics'
import { TrustSection, LandingFooter, Section } from '@/components/landing/sections'
import { NewsletterSection } from '@/components/landing/newsletter-section'

export const metadata: Metadata = {
  title: 'Boletín de Nichos — demanda del Estado que nadie cubrió',
  description:
    'Recibí por email las licitaciones de tu rubro que quedaron desiertas o con ofertas rechazadas: demanda del Estado insatisfecha.',
  alternates: { canonical: '/boletin-de-nichos' },
  openGraph: {
    type: 'website',
    locale: 'es_UY',
    siteName: 'Cribal',
    title: 'Boletín de Nichos',
    description: 'Licitaciones desiertas o con ofertas rechazadas de tu rubro, en tu correo.',
  },
}

export default function BoletinDeNichosPage() {
  return (
    <div className="min-h-screen bg-[#f0f9ff] text-[#475569]">
      <LandingAnalytics />
      <LandingHeader />
      <main>
        <Section labelledBy="boletin-title">
          <h1
            id="boletin-title"
            className="max-w-3xl text-balance text-3xl font-semibold tracking-[-0.4px] text-[#0c1e3c] sm:text-4xl"
          >
            Nichos: demanda del Estado que nadie cubrió
          </h1>
          <div className="mt-8">
            <NewsletterSection />
          </div>
        </Section>
        <TrustSection />
      </main>
      <LandingFooter />
    </div>
  )
}
