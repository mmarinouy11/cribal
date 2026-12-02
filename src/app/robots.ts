import type { MetadataRoute } from 'next'
import { SITE_URL } from '@/content/landing/site'

// Allow the public marketing pages; keep the authenticated app and APIs out of
// the index.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: ['/', '/socios', '/empresas', '/precios', '/boletin-de-nichos'],
      disallow: [
        '/tablero',
        '/oportunidades',
        '/nichos',
        '/ejecuciones',
        '/perfil',
        '/configuracion',
        '/admin',
        '/login',
        '/register',
        '/api/',
      ],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
  }
}
