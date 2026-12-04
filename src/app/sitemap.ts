import type { MetadataRoute } from 'next'
import { SITE_URL } from '@/content/landing/site'

// Public marketing pages only (the authenticated app is disallowed in robots).
export default function sitemap(): MetadataRoute.Sitemap {
  const routes = [
    '',
    '/socios',
    '/empresas',
    '/precios',
    '/boletin-de-nichos',
    '/privacidad',
    '/terminos',
  ]
  const now = new Date()
  return routes.map((path) => ({
    url: `${SITE_URL}${path}`,
    lastModified: now,
    changeFrequency: 'weekly',
    priority: path === '' ? 1 : path === '/privacidad' || path === '/terminos' ? 0.3 : 0.8,
  }))
}
