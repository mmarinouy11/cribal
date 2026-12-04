// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  consentPlainText,
  CONSENT_TEXT,
  legalEntity,
  privacyPolicy,
  termsOfService,
  type LegalDocument,
} from '../copy'
import { isPublicPath } from '../../../lib/middleware-paths'

const LEGAL_VARS = ['LEGAL_ENTITY_NAME', 'LEGAL_ENTITY_RUT', 'LEGAL_ENTITY_ADDRESS', 'LANDING_CONTACT_EMAIL']

function withEnv<T>(values: Partial<Record<string, string>>, fn: () => T): T {
  const saved = Object.fromEntries(LEGAL_VARS.map((k) => [k, process.env[k]]))
  for (const k of LEGAL_VARS) delete process.env[k]
  Object.assign(process.env, values)
  try {
    return fn()
  } finally {
    for (const k of LEGAL_VARS) {
      if (saved[k] === undefined) delete process.env[k]
      else process.env[k] = saved[k]
    }
  }
}

function text(doc: LegalDocument): string {
  return [doc.title, doc.intro, ...doc.sections.flatMap((s) => [s.heading, ...(s.paragraphs ?? []), ...(s.items ?? [])])].join('\n')
}

test('without env vars: neutral phrases, never a placeholder', () => {
  withEnv({}, () => {
    for (const doc of [privacyPolicy(), termsOfService()]) {
      const t = text(doc)
      assert.ok(!/TODO|undefined|null|\[|\{|XXX|<|>/.test(t), `placeholder in ${doc.title}`)
      assert.ok(t.includes('el titular del servicio'))
      assert.ok(t.includes('formulario de contacto'))
    }
  })
})

test('with env vars: entity name, RUT, address and email are shown', () => {
  withEnv(
    {
      LEGAL_ENTITY_NAME: 'Cribal SAS',
      LEGAL_ENTITY_RUT: '210000000011',
      LEGAL_ENTITY_ADDRESS: 'Montevideo',
      LANDING_CONTACT_EMAIL: 'soporte@cribal.uy',
    },
    () => {
      assert.equal(legalEntity().description, 'Cribal SAS (RUT 210000000011, con domicilio en Montevideo)')
      const t = text(privacyPolicy())
      assert.ok(t.includes('Cribal SAS (RUT 210000000011, con domicilio en Montevideo)'))
      assert.ok(t.includes('escribiendo a soporte@cribal.uy'))
    }
  )
})

test('privacy: Ley 18.331 rights and the required sections', () => {
  const t = text(privacyPolicy())
  assert.ok(t.includes('Ley N.º 18.331'))
  for (const right of ['acceso', 'rectificación', 'actualización', 'inclusión', 'supresión']) {
    assert.ok(t.includes(right), right)
  }
  for (const heading of ['Responsable', 'Para qué usamos tus datos', 'Qué datos recolectamos', 'Tus derechos', 'Cuánto tiempo los conservamos', 'Proveedores y transferencias', 'Seguridad']) {
    assert.ok(privacyPolicy().sections.some((s) => s.heading === heading), heading)
  }
  for (const provider of ['Railway', 'Resend', 'Anthropic']) assert.ok(t.includes(provider), provider)
})

test('terms: trial, payment, e-factura, USD + IVA, cancellation, ARCE independence', () => {
  const t = text(termsOfService())
  for (const needle of [
    'Plan Socio: 30 días de prueba',
    'Plan Empresa: 14 días de prueba',
    'no requiere tarjeta',
    'tarjeta de crédito',
    'e-factura',
    'dólares estadounidenses (USD) y no incluyen IVA',
    'podés cancelarlo cuando quieras; al cancelar no se renueva',
    'seguís usando el año ya pago y no se renueva',
    'sin vínculo con la Agencia Reguladora de Compras Estatales (ARCE)',
    'Limitación de responsabilidad',
  ]) {
    assert.ok(t.includes(needle), needle)
  }
})

test('consent text links both legal pages', () => {
  assert.equal(CONSENT_TEXT.privacy.href, '/privacidad')
  assert.equal(CONSENT_TEXT.terms.href, '/terminos')
  assert.ok(consentPlainText().includes('Política de privacidad'))
  assert.ok(consentPlainText().includes('Términos y condiciones'))
})

test('legal pages are public (no login redirect)', () => {
  assert.equal(isPublicPath('/privacidad'), true)
  assert.equal(isPublicPath('/terminos'), true)
})
