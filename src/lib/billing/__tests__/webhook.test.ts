// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { handleMpWebhook, type WebhookDeps } from '../webhook'
import { signatureManifest, signManifest } from '../signature'

const SECRET = 'test-webhook-secret'
const PRE = '523327643e8042c59ac7a0e551c4bd95'
const body = JSON.stringify({ id: 'evt-1', type: 'subscription_preapproval', action: 'updated', data: { id: PRE } })
const query = { 'data.id': PRE, type: 'subscription_preapproval' }

function signed(requestId = 'req-1', ts = '1767225600') {
  return `ts=${ts},v1=${signManifest(signatureManifest(PRE, requestId, ts), SECRET)}`
}

function harness(over: Partial<WebhookDeps> = {}) {
  const lines: string[] = []
  const seen = new Set<string>()
  const deps: WebhookDeps = {
    secret: SECRET,
    enabled: true,
    record: async (n) => {
      const duplicate = seen.has(n.providerEventId)
      seen.add(n.providerEventId)
      return { id: `stored-${n.providerEventId}`, duplicate }
    },
    process: async () => 'processed',
    log: (line) => void lines.push(line),
    ...over,
  }
  return { deps, lines }
}

test('webhook: an invalid signature is rejected (401) and logged with type and id, nothing sensitive', async () => {
  const h = harness()
  const result = await handleMpWebhook({ query, raw: body, signature: 'ts=1,v1=deadbeef', requestId: 'req-1' }, h.deps)
  assert.equal(result.status, 401)
  assert.deepEqual(h.lines, [`[CRIBAL][BILLING] webhook type=subscription_preapproval id=${PRE} resultado=firma inválida`])
  assert.ok(!h.lines[0].includes('deadbeef') && !h.lines[0].includes(SECRET))
  const unsigned = harness({ secret: '' })
  await handleMpWebhook({ query, raw: body, signature: null, requestId: null }, unsigned.deps)
  assert.match(unsigned.lines[0], /resultado=firma inválida \(falta MP_WEBHOOK_SECRET\)/)
})

test('webhook: every request leaves one line — procesado, duplicado, error', async () => {
  const h = harness()
  const first = await handleMpWebhook({ query, raw: body, signature: signed(), requestId: 'req-1' }, h.deps)
  await first.processing
  const again = await handleMpWebhook({ query, raw: body, signature: signed(), requestId: 'req-1' }, h.deps)
  assert.deepEqual([first.status, again.status], [200, 200])
  assert.deepEqual(h.lines, [
    `[CRIBAL][BILLING] webhook type=subscription_preapproval id=${PRE} resultado=procesado`,
    `[CRIBAL][BILLING] webhook type=subscription_preapproval id=${PRE} resultado=duplicado`,
  ])

  const failing = harness({ process: async () => 'failed' })
  await (await handleMpWebhook({ query, raw: body, signature: signed(), requestId: 'req-1' }, failing.deps)).processing
  assert.match(failing.lines[0], /resultado=error \(se reintenta en el job diario\)/)

  const notStored = harness({ record: async () => Promise.reject(new Error('db down')) })
  const r = await handleMpWebhook({ query, raw: body, signature: signed(), requestId: 'req-1' }, notStored.deps)
  assert.equal(r.status, 500)
  assert.match(notStored.lines[0], /resultado=error \(no se pudo guardar: db down\)/)
})

test('webhook: billing off → stored, not processed, and logged as such', async () => {
  let processed = false
  const h = harness({ enabled: false, process: async () => ((processed = true), 'processed') })
  const r = await handleMpWebhook({ query, raw: body, signature: signed(), requestId: 'req-1' }, h.deps)
  assert.equal(r.status, 200)
  assert.equal(processed, false)
  assert.match(h.lines[0], /resultado=guardado \(cobro deshabilitado\)/)
})
