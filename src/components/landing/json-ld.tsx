import { SITE_URL, SITE_NAME } from '@/content/landing/site'
import { PLANS } from '@/content/landing/pricing'
import { planOffer } from '@/content/landing/structured-data'

export function LandingJsonLd() {
  const data = [
    {
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: SITE_NAME,
      url: SITE_URL,
      logo: `${SITE_URL}/logo-email.png`,
    },
    {
      '@context': 'https://schema.org',
      '@type': 'SoftwareApplication',
      name: SITE_NAME,
      applicationCategory: 'BusinessApplication',
      operatingSystem: 'Web',
      url: SITE_URL,
      description:
        'Gestión de licitaciones de ARCE para estudios, consultores y empresas: tablero multi-cliente, alertas, nichos y precios de referencia.',
      offers: PLANS.map(planOffer),
    },
  ]
  return (
    <script
      type="application/ld+json"
      // Static, non-user content — safe to inline.
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }}
    />
  )
}
