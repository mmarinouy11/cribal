// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { isPublicPath, isStaticAsset } from '../middleware-paths'

test('static assets are public (never redirected to /login)', () => {
  const assets = [
    '/logo-email.png', // broke emails before this fix
    '/favicon.svg',
    '/landing/hero-tablero.png',
    '/landing/nested/shot.webp',
    '/robots.txt',
    '/sitemap.xml',
    '/site.webmanifest',
    '/fonts/GeistVF.woff',
    '/fonts/GeistMonoVF.woff2',
    '/js/script.js',
    '/styles.css',
    '/photo.JPEG', // extension match is case-insensitive
  ]
  for (const path of assets) {
    assert.equal(isStaticAsset(path), true, `${path} should be a static asset`)
    assert.equal(isPublicPath(path), true, `${path} should be public`)
  }
})

test('protected app pages require a session', () => {
  for (const path of ['/tablero', '/oportunidades', '/oportunidades/123', '/configuracion', '/nichos']) {
    assert.equal(isPublicPath(path), false, `${path} should be protected`)
    assert.equal(isStaticAsset(path), false)
  }
})

test('public marketing and auth pages need no session', () => {
  for (const path of [
    '/',
    '/precios',
    '/socios',
    '/empresas',
    '/boletin-de-nichos',
    '/login',
    '/register',
    '/recuperar',
    '/recuperar/abc123',
    '/baja',
    '/api/auth/session',
    '/api/catalog/search',
  ]) {
    assert.equal(isPublicPath(path), true, `${path} should be public`)
  }
})

test('a page path that merely contains a dotless segment is not a static asset', () => {
  // A reset token (base64url, no dot) must not be misread as a file.
  assert.equal(isStaticAsset('/recuperar/aB_c-123'), false)
  assert.equal(isStaticAsset('/precios'), false)
})
