import assert from 'node:assert/strict'
import test from 'node:test'
import type { CompanyConfig } from '@prisma/client'
import { plural, pluralWord } from '../plural'
import { buildDigestHtml, buildDigestText, buildSubject, digestHeadline } from '@/lib/email/digest'

test('plural: one for exactly 1, many otherwise (0 too)', () => {
  assert.equal(plural(1, 'llamado nuevo', 'llamados nuevos'), '1 llamado nuevo')
  assert.equal(plural(2, 'llamado nuevo', 'llamados nuevos'), '2 llamados nuevos')
  assert.equal(plural(0, 'relevante', 'relevantes'), '0 relevantes')
  assert.equal(plural(1, 'gestión', 'gestiones'), '1 gestión')
  assert.equal(pluralWord(1, 'Encontrado', 'Encontrados'), 'Encontrado')
})

test('digest header and subject: "1 relevante · 1 cierre próximo · 1 resultado"', () => {
  assert.equal(digestHeadline(1, 1, 1), '1 relevante · 1 cierre próximo · 1 resultado')
  assert.equal(digestHeadline(3, 0, 2), '3 relevantes · 0 cierres próximos · 2 resultados')
  assert.equal(
    buildSubject('Visuar Uruguay', { relevant: 1, closings: 1, gestiones: 1 }),
    'Cribal · Visuar Uruguay — 1 relevante · 1 cierre próximo · 1 gestión por vencer'
  )
  const company = { companyName: 'Visuar Uruguay' } as unknown as CompanyConfig
  const now = new Date('2026-12-09T15:00:00Z')
  const text = buildDigestText([], [], [], company, '9 de diciembre', { now })
  assert.ok(text.includes('0 relevantes · 0 cierres próximos · 0 resultados'))
  const html = buildDigestHtml([], [], [], company, '9 de diciembre', { now })
  assert.ok(html.includes('>Relevantes<'))
  assert.ok(!/\b1 (relevantes|resultados|gestiones)\b/.test(text))
})
