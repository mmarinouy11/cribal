// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import type { NormalizedTender } from '../normalizer'
import { filterExclusions, NAMED_SUPPLIER_PREFIX } from '../exclusionFilter'
import type { TenderMatchData } from '../match-text'
import { tenderMatchText } from '../match-text'
import { directPurchaseNamedSupplier, namedSupplierPhrase } from '../named-supplier'
import { matchTokens } from '@/lib/text/keyword-match'

// Fixtures: the ARCE data of each call (RSS title/description, the detail
// page's object and item names) as fetched on 18/12/2026.
interface Fixture {
  tender: NormalizedTender
  data: TenderMatchData
}

function fixture(id: string, header: string, tenderType: string, organismo: string, object: string, items: string[]): Fixture {
  return {
    tender: {
      tenderId: id,
      opportunityId: `arce|${id}`,
      title: `${header} - ${organismo} | ${organismo}`,
      description: `${object}<br/> Recepción de ofertas hasta: 23/12/2026 12:00hs`,
      url: `https://www.comprasestatales.gub.uy/consultas/detalle/id/${id}`,
      publicationDate: new Date('2026-12-18T13:05:00Z'),
      organismo,
      tenderType,
      source: 'ARCE',
    },
    data: { itemNames: items, articleCodes: [], objectDescription: object },
  }
}

const OSE_FUSIONAR = fixture(
  '1396430',
  'Compra Directa 90173/2026',
  'Compra Directa',
  'Administración de las Obras Sanitarias del Estado',
  'SOPORTE Y MANTENIMIENTO SOFTWARE A EMPRESA FUSIONAR, asi como gastos de traslados en el Ejercicio 2027.',
  ['MANTENIMIENTO DE SOFTWARE']
)
const EJERCITO_CRIMEWALL = fixture(
  '1394426',
  'Licitación Abreviada 1647/2026',
  'Licitación Abreviada',
  'Comando General del Ejército',
  'Renovación de licencia de software SL Crimewall.',
  ['RENOVACION DE LICENCIA DE SOFTWARE']
)
const INAU_PAN = fixture(
  '1395428',
  'Compra Directa 6005/2026',
  'Compra Directa',
  'Instituto del Niño y Adolescente del Uruguay INAU',
  'ADQUISICIÓN DE PAN Y BIZCOCHOS PARA INAU RÍO NEGRO',
  ['PAN PORTEÑO', 'BIZCOCHOS COMUNES']
)
const ASSE_PAN = fixture(
  '1396064',
  'Compra Directa 376/2026',
  'Compra Directa',
  'Centro de Rehabilitación Médico Ocupacional y Sicosocial',
  'ADQUISICIÓN DE PAN PORTEÑO .',
  ['PAN PORTEÑO']
)
const MRREE_FORTINET = fixture(
  '1393883',
  'Concurso de Precios 5/2026',
  'Concurso de Precios',
  'Ministerio de Relaciones Exteriores',
  'Concurso de precios Nº 05/26 - Adquisición y renovación de licenciamiento  de seguridad de la plataforma Fortinet de Cancillería',
  ['FIREWALL DE HARDWARE', 'SOFTWARE DE TERMINALES DE RED PRIVADA VIRTUAL (VPN)', 'SOFTWARE DE GESTION DE INCIDENTES']
)

function run(fixtures: Fixture[], keywords: string[]) {
  const data = new Map(fixtures.map((f) => [f.tender.tenderId, f.data]))
  return filterExclusions(fixtures.map((f) => f.tender), [], keywords, data, [])
}

test('1396430 (OSE, compra directa "A EMPRESA FUSIONAR") is excluded before triage and AI', () => {
  const result = run([OSE_FUSIONAR], ['software', 'mantenimiento de software'])
  assert.equal(result.passed.length, 0)
  assert.equal(result.rejected.length, 1)
  assert.equal(result.rejected[0].reason, `${NAMED_SUPPLIER_PREFIX} "a empresa fusionar"`)
})

test('common direct purchases of bread (1395428, 1396064) and the Fortinet concurso (1393883) are not excluded', () => {
  assert.deepEqual(run([INAU_PAN, ASSE_PAN], ['pan', 'bizcochos']).passed.map((t) => t.tenderId), ['1395428', '1396064'])
  assert.deepEqual(run([MRREE_FORTINET], ['firewall', 'ciberseguridad']).passed.map((t) => t.tenderId), ['1393883'])
})

test('1394426 (SL Crimewall) is a licitación abreviada: a named product, not a named supplier — left to the AI', () => {
  assert.deepEqual(run([EJERCITO_CRIMEWALL], ['software']).passed.map((t) => t.tenderId), ['1394426'])
})

test('the rule needs a direct purchase: the same text in a licitación is not excluded', () => {
  const text = tenderMatchText(OSE_FUSIONAR.tender, OSE_FUSIONAR.data)
  assert.equal(directPurchaseNamedSupplier('Compra Directa', text), 'a empresa fusionar')
  assert.equal(directPurchaseNamedSupplier('Compra por Excepción', text), 'a empresa fusionar')
  assert.equal(directPurchaseNamedSupplier('Licitación Abreviada', text), null)
})

test('named supplier phrases vs generic ones', () => {
  const named = (s: string) => namedSupplierPhrase(matchTokens(s))
  assert.equal(named('Mantenimiento de licencias a la firma Sonda Uruguay'), 'a la firma sonda')
  assert.equal(named('Repuestos al proveedor Tecnogroup S.A.'), 'al proveedor tecnogroup')
  assert.equal(named('Renovación de soporte, proveedor exclusivo'), 'proveedor exclusivo')
  assert.equal(named('Único proveedor en plaza'), 'unico proveedor')
  // Generic: describes the supplier, does not name it.
  assert.equal(named('Servicio de limpieza a cargo de empresa especializada'), null)
  assert.equal(named('Contratación de servicio a empresa especializada en fumigación'), null)
  assert.equal(named('Obra a la empresa que resulte adjudicataria'), null)
  assert.equal(named('Adquisición de pan y bizcochos para INAU Río Negro'), null)
  assert.equal(named('Traslado de equipos a empresa'), null)
})
