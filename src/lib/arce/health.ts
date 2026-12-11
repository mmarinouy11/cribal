import dns from 'node:dns/promises'
import net from 'node:net'
import { familyFeedUrl } from './catalog'
import { arceFetch, isArceProxyEnabled, maskedProxyUrl } from '../scraper/arce-http'

// Connectivity to ARCE from wherever this runs: for the homepage and the
// family-2 RSS feed, DNS, TCP 443 and HTTP separately, so a failure can be
// pinned to its layer. Shared by `npm run arce:health` and the 11:30 job.

const USER_AGENT = 'Mozilla/5.0 (compatible; Cribal/1.0)'
export const STEP_TIMEOUT_MS = 30_000
const IPIFY_URL = 'https://api.ipify.org'

export const HEALTH_TARGETS = ['https://www.comprasestatales.gub.uy/', familyFeedUrl(2)]

/** The RSS feed: the one that must answer for the criba to work. */
export const RSS_TARGET = HEALTH_TARGETS[1]

export interface StepResult {
  ok: boolean
  text: string
}

export interface TargetHealth {
  url: string
  dns: StepResult
  tcp: StepResult
  http: StepResult
}

export interface ArceHealth {
  ip: string | null
  proxy: string | null
  targets: TargetHealth[]
  /** The RSS answered over HTTP (2xx / 3xx). */
  ok: boolean
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timeout ${ms / 1000}s`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

/** This server's outbound IP (null when it cannot be determined). */
export async function egressIp(timeoutMs = 10_000): Promise<string | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(IPIFY_URL, { signal: controller.signal, cache: 'no-store' })
    const ip = (await res.text()).trim()
    return /^[0-9a-f.:]+$/i.test(ip) ? ip : null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

async function checkDns(host: string): Promise<StepResult> {
  const start = Date.now()
  try {
    const records = await withTimeout(dns.lookup(host, { all: true }), STEP_TIMEOUT_MS)
    return { ok: true, text: `DNS: OK (${records.map((r) => r.address).join(', ')}, ${Date.now() - start}ms)` }
  } catch (error) {
    return { ok: false, text: `DNS: FALLA (${error instanceof Error ? error.message : String(error)})` }
  }
}

function checkTcp(host: string, port: number): Promise<StepResult> {
  return new Promise((resolve) => {
    const start = Date.now()
    const socket = net.connect({ host, port })
    socket.setTimeout(STEP_TIMEOUT_MS)
    socket.once('connect', () => {
      socket.destroy()
      resolve({ ok: true, text: `TCP ${port}: OK (${Date.now() - start}ms)` })
    })
    socket.once('timeout', () => {
      socket.destroy()
      resolve({ ok: false, text: `TCP ${port}: FALLA (timeout ${STEP_TIMEOUT_MS / 1000}s)` })
    })
    socket.once('error', (error: Error) => {
      socket.destroy()
      resolve({ ok: false, text: `TCP ${port}: FALLA (${error.message})` })
    })
  })
}

async function checkHttp(url: string): Promise<StepResult> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), STEP_TIMEOUT_MS)
  const start = Date.now()
  try {
    // arceFetch honors ARCE_PROXY_URL when set.
    const res = await arceFetch(url, { headers: { 'User-Agent': USER_AGENT }, cache: 'no-store', signal: controller.signal })
    return { ok: res.status < 400, text: `HTTP: ${res.status} (${Date.now() - start}ms)` }
  } catch (error) {
    const message =
      error instanceof Error && error.name === 'AbortError'
        ? `timeout ${STEP_TIMEOUT_MS / 1000}s`
        : error instanceof Error
          ? error.message
          : String(error)
    return { ok: false, text: `HTTP: FALLA (${message})` }
  } finally {
    clearTimeout(timer)
  }
}

export async function diagnoseArce(): Promise<ArceHealth> {
  const ip = await egressIp(STEP_TIMEOUT_MS)
  const targets: TargetHealth[] = []
  for (const url of HEALTH_TARGETS) {
    const host = new URL(url).hostname
    targets.push({ url, dns: await checkDns(host), tcp: await checkTcp(host, 443), http: await checkHttp(url) })
  }
  return {
    ip,
    proxy: isArceProxyEnabled() ? maskedProxyUrl() : null,
    targets,
    ok: healthOk(targets),
  }
}

/** ARCE is reachable when the RSS feed answers over HTTP. Pure. */
export function healthOk(targets: readonly TargetHealth[]): boolean {
  return targets.find((t) => t.url === RSS_TARGET)?.http.ok ?? false
}

/** The diagnosis as text (the e-mail body and the script's output). Pure. */
export function healthReportText(h: ArceHealth): string[] {
  return [
    `IP de salida: ${h.ip ?? 'no se pudo determinar'}`,
    `Proxy ARCE: ${h.proxy ? `ACTIVO (${h.proxy})` : 'no configurado (conexión directa)'}`,
    ...h.targets.flatMap((t) => [`Objetivo: ${t.url}`, `  ${t.dns.text}`, `  ${t.tcp.text}`, `  ${t.http.text}`]),
  ]
}
