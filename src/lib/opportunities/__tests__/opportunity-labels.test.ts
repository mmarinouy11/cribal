// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  naturalizeLegacyItemsTitle,
  opportunityPedido,
  opportunityObjeto,
  opportunityCallLabel,
  type PedidoFields,
} from '../opportunity-labels'

function fields(overrides: Partial<PedidoFields>): PedidoFields {
  return {
    title: 'Compra Directa 1/2026 - Objeto',
    organismo: null,
    description: null,
    objectDescription: null,
    ...overrides,
  }
}

test('strips a leading procedure-type + number prefix', () => {
  const p = opportunityPedido(
    fields({ objectDescription: 'Compra Directa 152/2026 - Reparación de techos' })
  )
  assert.equal(p.text, 'Reparación de techos')
  assert.equal(p.kind, 'text')
})

test('strips "Licitación Abreviada N° 12/2026:" prefix (unaccented, uppercase)', () => {
  const p = opportunityPedido(
    fields({ objectDescription: 'LICITACION ABREVIADA N° 12/2026: SERVICIO DE LIMPIEZA' })
  )
  // Prefix removed, and mostly-uppercase remainder lowered to sentence case.
  assert.equal(p.text, 'Servicio de limpieza')
})

test('strips a leading organismo name', () => {
  const p = opportunityPedido(
    fields({
      organismo: 'Ministerio del Interior',
      objectDescription: 'Ministerio del Interior - Adquisición de chalecos',
    })
  )
  assert.equal(p.text, 'Adquisición de chalecos')
})

test('mostly-uppercase text becomes sentence case', () => {
  const p = opportunityPedido(fields({ objectDescription: 'ADQUISICIÓN DE COMPUTADORAS' }))
  assert.equal(p.text, 'Adquisición de computadoras')
})

test('truncates to ~120 chars with an ellipsis, keeping full intact', () => {
  const long = `Servicio integral ${'muy largo '.repeat(30)}`.trim()
  const p = opportunityPedido(fields({ objectDescription: long }))
  assert.ok(p.text.length <= 120)
  assert.ok(p.text.endsWith('…'))
  assert.equal(p.full.length > p.text.length, true)
})

// MAIL1.4: the title rule — object, else a useful description, else the items.
const TOYS = [
  'PELOTA DE PLASTICO', 'Pelota de goma', 'HERRAMIENTAS DE JUGUETE', 'Juguete antiestres', 'Peluche', 'Muñeca',
  'Auto a fricción', 'Bloques', 'Rompecabezas', 'Yo-yo', 'Trompo', 'Burbujero', 'Masa para modelar', 'Crayolas', 'Pizarra',
]

test('title rule 1: the clean object when it is not generic', () => {
  const p = opportunityPedido(
    fields({ objectDescription: 'Adquisición de juguetes didácticos para CAIF', description: 'Ver adjunto' }),
    TOYS
  )
  assert.equal(p.kind, 'text')
  assert.equal(p.text, 'Adquisición de juguetes didácticos para CAIF')
})

test('title rule 2: generic object, useful feed description → the description, cut at 120 by word', () => {
  const description =
    'Juguetes para los centros de primera infancia del departamento: pelotas, juegos de encastre, muñecos de tela y materiales de motricidad fina'
  const p = opportunityPedido(fields({ objectDescription: 'Según pliego', description }), TOYS)
  assert.equal(p.kind, 'text')
  assert.ok(p.text.startsWith('Juguetes para los centros de primera infancia'))
  assert.ok(p.text.length <= 121 && p.text.endsWith('…'))
  assert.ok(description.startsWith(p.text.slice(0, -1)))
})

test('title rule 3: generic object and instruction-only description → two items + "y N más"', () => {
  const p = opportunityPedido(
    fields({ objectDescription: 'SE ADJUNTA IMAGEN DE REFERNCIA MEDIDAS 30CM X 40 CM ADJUNTAR', description: 'Ver adjunto' }),
    TOYS
  )
  assert.equal(p.kind, 'items')
  assert.equal(p.text, 'Pelota de plastico, pelota de goma y 13 más')
})

test('title rule 3: identical item names count once; one or two names read naturally', () => {
  const generic = fields({ title: 'ADQUISICIÓN ARTÍCULOS - VARIOS', description: 'Según detalle' })
  assert.equal(
    opportunityPedido(generic, ['Equipo de aire acondicionado split', 'EQUIPO DE AIRE ACONDICIONADO SPLIT']).text,
    'Equipo de aire acondicionado split'
  )
  assert.equal(opportunityPedido(generic, ['Resma A4', 'Marcador']).text, 'Resma A4 y marcador')
  assert.equal(opportunityPedido(generic, ['Resma A4', 'Marcador', 'Cinta']).text, 'Resma A4, marcador y 1 más')
  assert.equal(opportunityPedido(generic, ['PVC tubo', 'IPS caño']).text, 'PVC tubo y IPS caño')
})

test('strips a leading expediente code when enough text remains', () => {
  const p = opportunityPedido(fields({ objectDescription: 'E 679/26- Reparación de techos del anexo' }))
  assert.equal(p.text, 'Reparación de techos del anexo')
})

test('strips a 4-digit-year expediente code', () => {
  const p = opportunityPedido(fields({ objectDescription: 'EXP 12/2026 - Servicio de vigilancia nocturna' }))
  assert.equal(p.text, 'Servicio de vigilancia nocturna')
})

test('keeps the expediente code when stripping would leave too little text', () => {
  const p = opportunityPedido(fields({ objectDescription: 'E 679/26 - Cámaras' }))
  // Remainder "Cámaras" (< 15 chars) would be meaningless, so leave the text intact.
  assert.ok(p.text.includes('679/26'))
})

test('opportunityObjeto lowers mostly-uppercase object to sentence case', () => {
  assert.equal(
    opportunityObjeto({
      title: 'x',
      organismo: null,
      tenderType: null,
      description: null,
      objectDescription: 'ADQUISICIÓN DE COMPUTADORAS DE ESCRITORIO',
    }),
    'Adquisición de computadoras de escritorio'
  )
})

test('opportunityCallLabel falls back to the title when tenderType is null', () => {
  const label = opportunityCallLabel(
    { title: 'Compra Directa 24/2026 | Ministerio X', tenderType: null },
    { shortType: true }
  )
  assert.equal(label, 'Compra 24/2026')
})

test('opportunityCallLabel resolves an unaccented uppercase title type', () => {
  const label = opportunityCallLabel(
    { title: 'LICITACION ABREVIADA 619/2026 | Intendencia', tenderType: 'Otro' },
    { shortType: true }
  )
  // "Otro" is ignored; the type is recovered from the title (accent-insensitive).
  assert.equal(label, 'Licitación 619/2026')
})

test('opportunityCallLabel leaves the number alone when no type is present', () => {
  const label = opportunityCallLabel(
    { title: 'Expediente 619/2026 | Organismo', tenderType: null },
    { shortType: true }
  )
  assert.equal(label, '619/2026')
})

test('generic text without items → falls back to cleaned text', () => {
  const p = opportunityPedido(
    fields({ title: 'ADQUISICIÓN ARTÍCULOS DE ALMACENES - PAPELERIA', description: 'Según detalle' })
  )
  assert.equal(p.kind, 'text')
})

test('does not duplicate the organismo when it is not a prefix', () => {
  const p = opportunityPedido(
    fields({ organismo: 'Intendencia de Salto', objectDescription: 'Compra de uniformes' })
  )
  // The organismo is shown in its own column, not inside the pedido.
  assert.equal(p.text, 'Compra de uniformes')
  assert.ok(!p.text.includes('Intendencia'))
})

test('AJUSTES1: natural item titles — "A, b y N más", "A y b", "A"', () => {
  const generic = { title: 'Compra Directa 1/2026', organismo: null, description: 'Ver adjunto', objectDescription: null }
  assert.equal(opportunityPedido(generic, ['CAMINADOR', 'ASPIRADORA DE MANO', 'Silla de ruedas']).text, 'Caminador, aspiradora de mano y 1 más')
  assert.equal(opportunityPedido(generic, ['Caminador', 'Aspiradora de mano']).text, 'Caminador y aspiradora de mano')
  assert.equal(opportunityPedido(generic, ['Caminador']).text, 'Caminador')
  assert.equal(opportunityPedido(generic, ['caminador', 'Caminador']).text, 'Caminador')
})

test('AJUSTES1: legacy "Ítems: …" titles become natural ones', () => {
  assert.equal(naturalizeLegacyItemsTitle('Ítems: Caminador, Aspiradora de mano'), 'Caminador y aspiradora de mano')
  assert.equal(naturalizeLegacyItemsTitle('Ítems: Caminador, Aspiradora de mano ×2 (+1 más)'), 'Caminador, aspiradora de mano y 1 más')
  assert.equal(naturalizeLegacyItemsTitle('Ítems: Caminador'), 'Caminador')
  assert.equal(
    naturalizeLegacyItemsTitle('Ítems: Caminador ×3, Aspiradora de mano, Silla (+4 más) · ASSE'),
    'Caminador, aspiradora de mano y 5 más · ASSE'
  )
  assert.equal(naturalizeLegacyItemsTitle('Ítems: PVC, Caño (+2 más)'), 'PVC, caño y 2 más')
  assert.equal(naturalizeLegacyItemsTitle('Resma A4, marcador y 13 ítems más · ANEP'), 'Resma A4, marcador y 13 más · ANEP')
  assert.equal(naturalizeLegacyItemsTitle('Resma A4, marcador y 1 ítem más'), 'Resma A4, marcador y 1 más')
  assert.equal(naturalizeLegacyItemsTitle('Adquisición de caminadores'), null)
  assert.equal(naturalizeLegacyItemsTitle('Caminador, aspiradora de mano y 1 más'), null)
})
