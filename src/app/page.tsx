import type { Metadata } from 'next'
import { LandingHeader } from '@/components/landing/landing-header'
import { LandingAnalytics } from '@/components/landing/analytics'
import {
  Hero,
  ProblemFacts,
  HowItWorks,
  SocioBand,
  Differentiators,
  PersonaCards,
  TrustSection,
  Faq,
  FinalCta,
  CamaraSection,
  LandingFooter,
  Section,
  SectionHeading,
} from '@/components/landing/sections'
import { PricingTable } from '@/components/landing/pricing-table'
import { billingConfig } from '@/lib/billing/config'
import { NewsletterSection } from '@/components/landing/newsletter-section'
import { LandingJsonLd } from '@/components/landing/json-ld'
import { homeFaqGroups, SEO, sharedDifferentiators } from '@/content/landing/copy'
import { resolvePersona, type SearchParams } from '@/content/landing/persona'

export const metadata: Metadata = {
  title: SEO.home.title,
  description: SEO.home.description,
  alternates: { canonical: '/' },
  openGraph: {
    type: 'website',
    locale: 'es_UY',
    siteName: 'Cribal',
    title: SEO.home.title,
    description: SEO.home.description,
  },
  twitter: {
    card: 'summary_large_image',
    title: SEO.home.title,
    description: SEO.home.twitterDescription,
  },
}

// The ?para=estudios / utm_campaign variant keeps canonical '/' (metadata above),
// so it never duplicates the page for search engines.
export default function LandingPage({ searchParams }: { searchParams?: SearchParams }) {
  const persona = resolvePersona(searchParams)
  return (
    <div className="min-h-screen bg-[#f0f9ff] text-[#475569]">
      <LandingJsonLd />
      <LandingAnalytics persona={persona} />
      <LandingHeader />
      <main>
        <Hero persona={persona} />
        <PersonaCards persona={persona} />
        <ProblemFacts />
        <HowItWorks />
        <Differentiators items={sharedDifferentiators()} />
        <SocioBand persona={persona} />

        <Section labelledBy="precios" className="bg-white">
          <SectionHeading id="precios">Precios</SectionHeading>
          <div className="mt-8">
            <PricingTable persona={persona} launchPrice={billingConfig().launchPrice} />
          </div>
        </Section>

        <Section labelledBy="boletin">
          <NewsletterSection />
        </Section>

        <TrustSection />
        <Faq groups={homeFaqGroups()} />
        <CamaraSection />
        <FinalCta persona={persona} />
      </main>
      <LandingFooter />
    </div>
  )
}
