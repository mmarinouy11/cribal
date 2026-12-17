// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { buildLabel } from '../niches'

const items = (...names: string[]) => names.map((name, i) => ({ itemNumber: i + 1, name }))

test('niche label: an instruction-only object falls back to the items (same rule as opportunities)', () => {
  const label = buildLabel(
    {
      title: 'Compra Directa 55/2026 - Intendencia de Rocha | Intendencia de Rocha',
      description: 'SE ADJUNTA IMAGEN DE REFERNCIA MEDIDAS 30CM X 40 CM ADJUNTAR',
      objectDescription: 'SE ADJUNTA IMAGEN DE REFERNCIA MEDIDAS 30CM X 40 CM ADJUNTAR',
      tenderItems: items('CARTEL DE CHAPA', 'Soporte metálico', 'Tornillos'),
    },
    'Intendencia de Rocha'
  )
  assert.equal(label, 'Cartel de chapa, soporte metálico y 1 ítem más · Intendencia de Rocha')
})

test('niche label: a real object is kept, with the organismo', () => {
  const label = buildLabel(
    { title: 'x', description: null, objectDescription: 'Servicio de mantenimiento de ascensores', tenderItems: null },
    'ASSE · ASSE'
  )
  assert.equal(label, 'Servicio de mantenimiento de ascensores · ASSE')
})
