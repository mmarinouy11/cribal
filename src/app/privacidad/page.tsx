import type { Metadata } from 'next'
import { LegalPage } from '@/components/landing/legal-page'
import { privacyPolicy } from '@/content/landing/copy'

export const metadata: Metadata = {
  title: 'Política de privacidad — Cribal',
  description: 'Qué datos trata Cribal, para qué y cómo ejercer tus derechos según la Ley 18.331.',
  alternates: { canonical: '/privacidad' },
}

export default function PrivacidadPage() {
  return <LegalPage doc={privacyPolicy()} />
}
