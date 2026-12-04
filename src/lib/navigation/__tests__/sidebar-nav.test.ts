// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { COMPANY_NAV_ITEMS, selectorCompanies, sidebarNavItems, sidebarOrgView } from '../sidebar-nav'
import { leavesAdminView } from '../../middleware-paths'

const hrefs = (mode: { isPlatformAdmin: boolean; adminView: boolean }) => sidebarNavItems(mode).map((i) => i.href)
const COMPANY = ['/tablero', '/oportunidades', '/nichos', '/ejecuciones', '/perfil', '/configuracion']

test('company user: company items only', () => {
  assert.deepEqual(hrefs({ isPlatformAdmin: false, adminView: false }), COMPANY)
})

test('platform admin (normal mode): company items + Admin', () => {
  assert.deepEqual(hrefs({ isPlatformAdmin: true, adminView: false }), [...COMPANY, '/admin'])
})

test('platform admin in "ver como": exactly what the company user sees (no Admin)', () => {
  const viewing = sidebarNavItems({ isPlatformAdmin: true, adminView: true })
  assert.deepEqual(viewing, sidebarNavItems({ isPlatformAdmin: false, adminView: false }))
  assert.deepEqual(viewing, [...COMPANY_NAV_ITEMS])
  assert.ok(!viewing.some((i) => i.href === '/admin'))
})

test('selector: no cross-company list in "ver como"', () => {
  const visuar = { id: 'b', name: 'Visuar' }
  const own = [{ id: 'a', name: 'Tenarai' }]
  const all = [visuar, ...own]
  assert.deepEqual(selectorCompanies({ isPlatformAdmin: true, adminView: true }, visuar, own, all), {
    companies: [visuar],
    allCompanies: [],
  })
  assert.deepEqual(selectorCompanies({ isPlatformAdmin: true, adminView: false }, own[0], own, all), {
    companies: own,
    allCompanies: all,
  })
  assert.deepEqual(selectorCompanies({ isPlatformAdmin: false, adminView: false }, own[0], own, all), {
    companies: own,
    allCompanies: [],
  })
})

test('opening /admin ends the view; other paths do not', () => {
  assert.equal(leavesAdminView('/admin'), true)
  assert.equal(leavesAdminView('/admin/x'), true)
  assert.equal(leavesAdminView('/administracion'), false)
  assert.equal(leavesAdminView('/tablero'), false)
  assert.equal(leavesAdminView('/api/admin/leads'), false)
})

test('"Mi organización" only for org OWNER/ADMIN, never in the admin view', () => {
  assert.deepEqual(hrefs({ isPlatformAdmin: false, adminView: false }), COMPANY)
  assert.deepEqual(
    sidebarNavItems({ isPlatformAdmin: false, canManageOrg: true, adminView: false }).map((i) => i.href),
    [...COMPANY, '/organizacion']
  )
  assert.deepEqual(
    sidebarNavItems({ isPlatformAdmin: true, canManageOrg: true, adminView: false }).map((i) => i.href),
    [...COMPANY, '/organizacion', '/admin']
  )
  assert.deepEqual(
    sidebarNavItems({ isPlatformAdmin: true, canManageOrg: true, adminView: true }).map((i) => i.href),
    COMPANY
  )
})

test('org heading and "＋ Agregar cliente": SOCIO managers only; EMPRESA unchanged', () => {
  const socio = { name: 'Estudio Pérez', kind: 'SOCIO' as const, canManage: true }
  assert.deepEqual(sidebarOrgView(socio, false), { heading: 'Estudio Pérez', addClientHref: '/organizacion/agregar' })
  assert.deepEqual(sidebarOrgView({ ...socio, canManage: false }, false), { heading: 'Estudio Pérez', addClientHref: null })
  assert.deepEqual(sidebarOrgView({ name: 'RR', kind: 'EMPRESA', canManage: true }, false), {
    heading: null,
    addClientHref: null,
  })
  assert.deepEqual(sidebarOrgView(socio, true), { heading: null, addClientHref: null })
  assert.deepEqual(sidebarOrgView(null, false), { heading: null, addClientHref: null })
})
