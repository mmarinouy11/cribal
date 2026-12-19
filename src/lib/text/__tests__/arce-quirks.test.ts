import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixArceInvertedQuestion } from '../arce-quirks'
import { cleanTenderTitle } from '../tender-title'

test('a spaced ¿ with no closing ? is a lost dash', () => {
  assert.equal(
    fixArceInvertedQuestion('Filtros para dispensador de agua potable ¿ Marca CLEAR'),
    'Filtros para dispensador de agua potable – Marca CLEAR'
  )
  assert.equal(
    fixArceInvertedQuestion('CD-2026-0313 ¿ REFACCIÓN Y CONSTRUCCIÓN DE VESTUARIOS'),
    'CD-2026-0313 – REFACCIÓN Y CONSTRUCCIÓN DE VESTUARIOS'
  )
  assert.equal(
    fixArceInvertedQuestion('Servicio audiovisual para Taller GTL AI (Global Teaching Labs ¿ Artificial Intelligence) con el MIT'),
    'Servicio audiovisual para Taller GTL AI (Global Teaching Labs – Artificial Intelligence) con el MIT'
  )
})

test('a real question stays as it is', () => {
  assert.equal(fixArceInvertedQuestion('¿Incluye instalación?'), '¿Incluye instalación?')
  assert.equal(fixArceInvertedQuestion('Equipos. ¿Incluye instalación? Sí'), 'Equipos. ¿Incluye instalación? Sí')
  assert.equal(fixArceInvertedQuestion('Consulta ¿ incluye flete?'), 'Consulta ¿ incluye flete?')
})

test('a paired ¿X¿ is a lost pair of quotes', () => {
  assert.equal(
    fixArceInvertedQuestion('ADQUISICIÓN DE BOLSAS DE RESIDUOS PARA EL MUNICIPIO ¿A¿ DE MONTEVIDEO'),
    'ADQUISICIÓN DE BOLSAS DE RESIDUOS PARA EL MUNICIPIO “A” DE MONTEVIDEO'
  )
  assert.equal(
    fixArceInvertedQuestion('Limpieza de predio Laguna del Sauce ¿Sierra Ballena¿'),
    'Limpieza de predio Laguna del Sauce “Sierra Ballena”'
  )
  assert.equal(
    fixArceInvertedQuestion('¿EXPLOTACIÓN DE SERVICIOS EN FESTIVAL TIERRA DE POETAS¿'),
    '“EXPLOTACIÓN DE SERVICIOS EN FESTIVAL TIERRA DE POETAS”'
  )
})

test('text without ¿ is returned untouched', () => {
  assert.equal(fixArceInvertedQuestion('Caminador'), 'Caminador')
  assert.equal(fixArceInvertedQuestion(''), '')
})

test('cleanTenderTitle repairs the feed text too', () => {
  assert.equal(
    cleanTenderTitle('Filtros para dispensador de agua potable ¿ Marca CLEAR Publicado:&nbsp;14/12/2026 11:00hs'),
    'Filtros para dispensador de agua potable – Marca CLEAR'
  )
})
