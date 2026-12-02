import type { Metadata } from 'next'
import localFont from 'next/font/local'
import './globals.css'
import { SITE_URL } from '@/content/landing/site'

// TODO(content): future SEO guide "Licitaciones para contadores" — not created yet.

const geistSans = localFont({
  src: './fonts/GeistVF.woff',
  variable: '--font-geist-sans',
  weight: '100 900',
})
const geistMono = localFont({
  src: './fonts/GeistMonoVF.woff',
  variable: '--font-geist-mono',
  weight: '100 900',
})

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: 'Cribal — Inteligencia de oportunidades',
  description: 'Monitoreo y clasificación de oportunidades de compras estatales (ARCE).',
  icons: { icon: '/favicon.svg', shortcut: '/favicon.svg' },
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="es">
      <head>
        {/* Tabler icons webfont — used for sidebar navigation icons. */}
        <link
          rel="stylesheet"
          href="https://cdn.jsdelivr.net/npm/@tabler/icons-webfont@3.31.0/dist/tabler-icons.min.css"
        />
      </head>
      <body className={`${geistSans.variable} ${geistMono.variable} antialiased`}>
        {children}
      </body>
    </html>
  )
}
