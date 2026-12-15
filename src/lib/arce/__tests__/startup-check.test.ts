// Run with: npm test (ts-node + Node's built-in test runner).
// The post-deploy ARCE check with a simulated diagnosis (no network, no DB).

import assert from 'node:assert/strict'
import test from 'node:test'
import type { ArceHealth } from '../health'
import {
  runStartupArceCheck,
  startupAlertKey,
  startupAlertSubject,
  STARTUP_DELAY_MS,
  STARTUP_RETRY_MS,
  type StartupCheckDeps,
} from '../startup-check'

const RSS = 'https://www.comprasestatales.gub.uy/rss'
function health(ok: boolean, ip: string | null = '34.1.2.3'): ArceHealth {
  return {
    ip,
    proxy: null,
    ok,
    targets: [
      {
        url: RSS,
        dns: { ok: true, text: 'DNS: OK (190.64.1.1, 5ms)' },
        tcp: { ok, text: ok ? 'TCP 443: OK (20ms)' : 'TCP 443: FALLA (timeout 30s)' },
        http: { ok, text: ok ? 'HTTP: 200 (300ms)' : 'HTTP: FALLA (timeout 30s)' },
      },
    ],
  }
}

/** Simulated deps: diagnoses in order, an in-memory once-per-key mail log. */
function harness(results: ArceHealth[], sentKeys = new Set<string>(), now = new Date('2026-12-14T15:10:00Z')) {
  const waits: number[] = []
  const logs: string[] = []
  const mails: { key: string; subject: string; lines: readonly string[] }[] = []
  let calls = 0
  const deps: StartupCheckDeps = {
    diagnose: async () => {
      const r = results[calls++]
      if (!r) throw new Error('diagnose called too many times')
      return r
    },
    sendMailOnce: async (key, subject, lines) => {
      if (sentKeys.has(key)) return false
      sentKeys.add(key)
      mails.push({ key, subject, lines })
      return true
    },
    wait: async (ms) => void waits.push(ms),
    log: (line) => void logs.push(line),
    now: () => now,
  }
  return { deps, waits, logs, mails, diagnoses: () => calls }
}

test('ARCE answers a minute after start: only a log line with the egress IP, no retry, no mail', async () => {
  const h = harness([health(true)])
  assert.equal(await runStartupArceCheck(h.deps), 'ok')
  assert.deepEqual(h.waits, [STARTUP_DELAY_MS])
  assert.equal(STARTUP_DELAY_MS, 60_000)
  assert.equal(h.diagnoses(), 1)
  assert.deepEqual(h.mails, [])
  assert.deepEqual(h.logs, ['[CRIBAL][ARCE] Arranque: IP de salida 34.1.2.3 — ARCE responde'])
})

test('fails, then answers on the retry 3 minutes later: logs, no mail', async () => {
  const h = harness([health(false), health(true)])
  assert.equal(await runStartupArceCheck(h.deps), 'ok-on-retry')
  assert.deepEqual(h.waits, [STARTUP_DELAY_MS, STARTUP_RETRY_MS])
  assert.equal(STARTUP_RETRY_MS, 180_000)
  assert.deepEqual(h.mails, [])
  assert.ok(h.logs.every((l) => l.includes('[CRIBAL][ARCE]')))
})

test('fails twice: one mail with the IP in the subject, the result and the redeploy hint', async () => {
  const h = harness([health(false), health(false, '35.9.9.9')])
  assert.equal(await runStartupArceCheck(h.deps), 'alerted')
  assert.equal(h.mails.length, 1)
  const [mail] = h.mails
  assert.equal(mail.subject, 'Cribal: después del deploy, ARCE no responde (IP de salida 35.9.9.9)')
  assert.ok(mail.lines.includes('Hacé redeploy en Railway hasta que arce:health dé OK.'))
  assert.ok(mail.lines.includes('IP de salida: 35.9.9.9'))
  assert.ok(mail.lines.includes('  TCP 443: FALLA (timeout 30s)'))
  assert.ok(mail.lines.includes('  HTTP: FALLA (timeout 30s)'))
  assert.equal(mail.key, '2026-12-14T2:arce_startup:35.9.9.9')
})

test('anti-spam: a restart with the same IP in the same 6-hour window does not mail again; another IP always does', async () => {
  const sent = new Set<string>()
  const first = harness([health(false), health(false, '35.9.9.9')], sent)
  assert.equal(await runStartupArceCheck(first.deps), 'alerted')
  const sameIp = harness([health(false), health(false, '35.9.9.9')], sent, new Date('2026-12-14T17:40:00Z'))
  assert.equal(await runStartupArceCheck(sameIp.deps), 'alert-already-sent')
  assert.deepEqual(sameIp.mails, [])
  const newIp = harness([health(false), health(false, '35.7.7.7')], sent, new Date('2026-12-14T17:45:00Z'))
  assert.equal(await runStartupArceCheck(newIp.deps), 'alerted')
  assert.equal(newIp.mails[0].subject, startupAlertSubject('35.7.7.7'))
  // Same IP in the next 6-hour window: alerts again.
  const later = harness([health(false), health(false, '35.9.9.9')], sent, new Date('2026-12-14T18:05:00Z'))
  assert.equal(await runStartupArceCheck(later.deps), 'alerted')
})

test('an unknown IP and an exception never break the start', async () => {
  assert.equal(startupAlertSubject(null), 'Cribal: después del deploy, ARCE no responde (IP de salida desconocida)')
  assert.equal(startupAlertKey(new Date('2026-12-14T03:00:00Z'), null), '2026-12-14T0:arce_startup:desconocida')
  const broken = harness([])
  assert.equal(await runStartupArceCheck(broken.deps), 'error')
  assert.match(broken.logs[0], /Error en el chequeo de arranque/)
})
