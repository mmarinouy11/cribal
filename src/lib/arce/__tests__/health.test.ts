import assert from 'node:assert/strict'
import test from 'node:test'
import { HEALTH_TARGETS, RSS_TARGET, healthOk, healthReportText, type TargetHealth } from '../health'
import { arceDownSubject } from '../health-job'

const ok = (text: string) => ({ ok: true, text })
const fail = (text: string) => ({ ok: false, text })

const targets = (rss: TargetHealth['http'], home: TargetHealth['http'] = ok('HTTP: 200 (120ms)')): TargetHealth[] => [
  { url: HEALTH_TARGETS[0], dns: ok('DNS: OK (200.40.1.1, 5ms)'), tcp: ok('TCP 443: OK (30ms)'), http: home },
  { url: RSS_TARGET, dns: ok('DNS: OK (200.40.1.1, 4ms)'), tcp: fail('TCP 443: FALLA (timeout 30s)'), http: rss },
]

test('ARCE is down when its RSS does not answer over HTTP (whatever the homepage does)', () => {
  assert.equal(healthOk(targets(ok('HTTP: 200 (300ms)'))), true)
  assert.equal(healthOk(targets(fail('HTTP: FALLA (timeout 30s)'))), false)
  assert.equal(healthOk(targets({ ok: false, text: 'HTTP: 503 (80ms)' })), false)
  assert.equal(healthOk([]), false)
})

test('the admin e-mail: subject with the outbound IP, body with every layer', () => {
  const health = { ip: '34.82.10.7', proxy: null, targets: targets(fail('HTTP: FALLA (timeout 30s)')), ok: false }
  assert.equal(arceDownSubject(health, false), 'Cribal: ARCE no responde desde el servidor (IP de salida 34.82.10.7)')
  assert.equal(
    arceDownSubject({ ip: null }, true),
    'Cribal: ARCE no responde desde el servidor (IP de salida desconocida) — sigue fallando a las 11:45'
  )
  const lines = healthReportText(health)
  assert.equal(lines[0], 'IP de salida: 34.82.10.7')
  assert.equal(lines[1], 'Proxy ARCE: no configurado (conexión directa)')
  assert.ok(lines.includes(`Objetivo: ${RSS_TARGET}`))
  assert.ok(lines.includes('  TCP 443: FALLA (timeout 30s)'))
  assert.ok(lines.includes('  HTTP: FALLA (timeout 30s)'))
})
