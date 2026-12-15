// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { compileTerms } from '@/lib/text/keyword-match'
import { applicableExclusion, findTermIn, splitTenderTitle, tenderMatchText } from '../match-text'
import { filterByKeywords } from '../keywordFilter'
import { filterExclusions } from '../exclusionFilter'
import type { NormalizedTender } from '../normalizer'

function tender(id: string, title: string, description = '', organismo = ''): NormalizedTender {
  return {
    tenderId: id,
    opportunityId: `arce|${id}`,
    title,
    description,
    url: `https://www.comprasestatales.gub.uy/consultas/detalle/id/${id}`,
    publicationDate: null,
    organismo,
    tenderType: 'Licitación Pública',
    source: 'ARCE',
  }
}

const TENARAI = ['desarrollo software', 'mantenimiento software', 'software a medida', 'actualización de versión']

test('title: the "Tipo N/AAAA - Organismo | Unidad" header and buyer are not searched', () => {
  assert.deepEqual(splitTenderTitle('Compra Directa 90122/2026 - OSE | Gerencia de Compras'), {
    object: '',
    buyer: ['OSE', 'Gerencia de Compras'],
  })
  assert.deepEqual(splitTenderTitle('REACTIVOS'), { object: 'REACTIVOS', buyer: [] })
  const t = tender('1', 'Compra Directa 12/2026 - ASSE | Centro Auxiliar de Pando', 'Reactivos para laboratorio', 'Centro Auxiliar de Pando')
  const text = tenderMatchText(t)
  assert.equal(findTermIn(compileTerms(['pan']), text), null)
  assert.equal(findTermIn(compileTerms(['compra directa']), text), null) // procedure type
  assert.equal(findTermIn(compileTerms(['asse']), text), null) // organismo
  assert.ok(findTermIn(compileTerms(['reactivos']), text))
})

test('the buyer is also removed from the description', () => {
  const t = tender('2', 'Licitación Abreviada 5/2026 - Intendencia de Canelones | Municipio de Pando', 'Municipio de Pando: limpieza de cunetas', 'Municipio de Pando')
  assert.equal(findTermIn(compileTerms(['pando']), tenderMatchText(t)), null)
  assert.ok(findTermIn(compileTerms(['limpieza']), tenderMatchText(t)))
})

test('Tenarai 1395077 BPS "SIB": found only through its items (Desarrollo de software)', () => {
  const t = tender('1395077', 'Licitación Pública 97/2026 - Banco de Previsión Social | Gerencia de Compras', 'Sistema Integral de Beneficios (SIB)')
  const items = new Map([['1395077', { itemNames: ['Desarrollo de software'], articleCodes: ['7061'] }]])
  assert.equal(filterByKeywords([t], TENARAI, []).passed.length, 0) // RSS alone says nothing useful
  assert.equal(filterByKeywords([t], TENARAI, [], { itemsByTenderId: items }).passed.length, 1)
})

test('Tenarai 1393895 ANTEL and 1393132 OSE pass by their items', () => {
  const antel = tender('1393895', 'Licitación Abreviada 109581/2026 - ANTEL | Compras', 'Servicios profesionales')
  const ose = tender('1393132', 'Compra Directa 90122/2026 - OSE | Compras', 'Contratación de servicios')
  const items = new Map([
    ['1393895', { itemNames: ['DESARROLLO DE SOFTWARE', 'MANTENIMIENTO DE SOFTWARE'], articleCodes: ['7061', '13175'] }],
    ['1393132', { itemNames: ['ACTUALIZACION DE VERSION DE SOFTWARE'], articleCodes: ['65218'] }],
  ])
  const { passed } = filterByKeywords([antel, ose], TENARAI, [], { itemsByTenderId: items })
  assert.deepEqual(passed.map((t) => t.tenderId), ['1393895', '1393132'])
})

test('the detail object is searched too', () => {
  const t = tender('3', 'Compra Directa 1/2026 - INAU | Compras', 'Ver pliego')
  const data = new Map([['3', { itemNames: [], articleCodes: [], objectDescription: 'Adquisición de pan para hogares' }]])
  assert.equal(filterByKeywords([t], ['pan'], [], { itemsByTenderId: data }).passed.length, 1)
})

test('exclusion rule: in the object → excluded; only in an item → excluded unless a keyword is in the object', () => {
  const exclusions = compileTerms(['impresora'])
  const keywords = compileTerms(['desarrollo software'])
  const inObject = tenderMatchText(tender('4', 'Compra de impresoras'))
  assert.equal(applicableExclusion(exclusions, keywords, inObject)?.term, 'impresora')

  const keywordInObject = tenderMatchText(tender('5', 'Desarrollo de software de gestión'), {
    itemNames: ['Desarrollo de software', 'Impresora láser'],
    articleCodes: [],
  })
  assert.equal(applicableExclusion(exclusions, keywords, keywordInObject), null)

  const keywordOnlyInItem = tenderMatchText(tender('6', 'Compra Directa 3/2026 - MEC | Compras', 'Equipamiento'), {
    itemNames: ['Desarrollo de software', 'Impresora láser'],
    articleCodes: [],
  })
  assert.equal(applicableExclusion(exclusions, keywords, keywordOnlyInItem)?.term, 'impresora')
})

test('filterExclusions applies the item rule with the base list', () => {
  const t = tender('7', 'Desarrollo de software para inventario')
  const items = new Map([['7', { itemNames: ['Desarrollo de software', 'Impresora térmica'], articleCodes: [] }]])
  assert.equal(filterExclusions([t], [], ['desarrollo software'], items).passed.length, 1)
  const generic = tender('8', 'Compra Directa 8/2026 - MEC | Compras', 'Equipamiento')
  const genericItems = new Map([['8', { itemNames: ['Impresora térmica'], articleCodes: [] }]])
  assert.equal(filterExclusions([generic], [], ['desarrollo software'], genericItems).passed.length, 0)
})
