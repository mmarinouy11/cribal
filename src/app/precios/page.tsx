import type { Metadata } from 'next'
import { LandingHeader } from '@/components/landing/landing-header'
import { LandingAnalytics } from '@/components/landing/analytics'
import { LandingJsonLd } from '@/components/landing/json-ld'
import { Faq, LandingFooter, Section, SectionHeading } from '@/components/landing/sections'
import { PricingTable } from '@/components/landing/pricing-table'
import { ContactForm } from '@/components/landing/contact-form'
import { ivaFaq } from '@/content/landing/copy'

export const metadata: Metadata = {
  title: 'Precios de Cribal — planes para socios y empresas',
  description:
    'Socio Inicial gratis, Socio desde USD 99/mes, Socio Red desde USD 349/mes y Empresa USD 29/mes. Anual con 2 meses gratis. Precios sin IVA.',
  alternates: { canonical: '/precios' },
  openGraph: {
    type: 'website',
    locale: 'es_UY',
    siteName: 'Cribal',
    title: 'Precios de Cribal',
    description: 'Planes para estudios, consultores y empresas. Anual con 2 meses gratis.',
  },
}

export default function PreciosPage() {
  return (
    <div className="min-h-screen bg-[#f0f9ff] text-[#475569]">
      <LandingJsonLd />
      <LandingAnalytics />
      <LandingHeader />
      <main>
        <Section labelledBy="precios-title">
          <h1 id="precios-title" className="text-balance text-3xl font-semibold tracking-[-0.4px] text-[#0c1e3c] sm:text-4xl">
            Precios
          </h1>
          <div className="mt-8">
            <PricingTable />
          </div>
        </Section>

        <Faq items={ivaFaq()} />

        <Section labelledBy="contacto" className="bg-white">
          <div className="grid gap-6 md:grid-cols-2 md:items-start">
            <div>
              <SectionHeading id="contacto">Hablemos</SectionHeading>
              <p className="mt-3 text-[#475569]">
                ¿Tenés 25 clientes o más, o querés un plan a medida para tu red? Escribinos y
                armamos una propuesta.
              </p>
            </div>
            <div className="rounded-2xl border border-[#e0f2fe] bg-[#f8fafc] p-5">
              <ContactForm interestPlan="socio-red" />
            </div>
          </div>
        </Section>
      </main>
      <LandingFooter />
    </div>
  )
}
