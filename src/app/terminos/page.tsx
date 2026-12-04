import type { Metadata } from 'next'
import { LegalPage } from '@/components/landing/legal-page'
import { termsOfService } from '@/content/landing/copy'

export const metadata: Metadata = {
  title: 'Términos y condiciones — Cribal',
  description: 'Condiciones de uso de Cribal: prueba gratis, precios, pago, cancelación y responsabilidades.',
  alternates: { canonical: '/terminos' },
}

export default function TerminosPage() {
  return <LegalPage doc={termsOfService()} />
}
