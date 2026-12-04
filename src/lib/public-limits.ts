import { headers } from 'next/headers'
import { createRateLimiter } from './rate-limit'

// Per-IP limits for the public (no-session) registration actions that cost
// money: Claude calls and ARCE reads. In-memory and per server instance, like the
// other limiters — a brake on abuse, not an exact quota.

export const RATE_LIMIT_MESSAGE = 'Demasiados intentos, probá de nuevo en un rato.'

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

/** Max public AI/ARCE calls per IP per hour, shared by every public action. */
export const PUBLIC_AI_CALLS_PER_HOUR = 20
/** Max completed registrations per IP per day. */
export const REGISTRATIONS_PER_DAY = 5

const aiLimiter = createRateLimiter(PUBLIC_AI_CALLS_PER_HOUR, HOUR_MS)
const registrationLimiter = createRateLimiter(REGISTRATIONS_PER_DAY, DAY_MS)

/**
 * Best-effort client IP. Prefers headers set by the edge (Cloudflare's
 * cf-connecting-ip, then x-real-ip) over the first X-Forwarded-For hop, which a
 * client can spoof; spoofing only weakens the limit, it never blocks others.
 */
export function clientIp(): string {
  const h = headers()
  const direct = h.get('cf-connecting-ip') ?? h.get('x-real-ip')
  if (direct?.trim()) return direct.trim()
  const fwd = h.get('x-forwarded-for')
  if (fwd) return fwd.split(',')[0]!.trim()
  return 'unknown'
}

/**
 * Count one public AI/ARCE call for this IP. Returns true (and logs) when the IP
 * is over the hourly limit — the caller then returns RATE_LIMIT_MESSAGE.
 */
export function publicAiCallLimited(action: string): boolean {
  const ip = clientIp()
  if (!aiLimiter.check(ip)) return false
  console.warn(`[CRIBAL][RATE] límite de IA pública alcanzado ip=${ip} acción=${action}`)
  return true
}

/**
 * True (and logs) when this IP already completed the daily maximum of
 * registrations. Does not count the attempt: call recordRegistration() only
 * after a registration succeeds, so failed attempts (e.g. a duplicate email)
 * never lock anyone out.
 */
export function registrationLimited(): boolean {
  const ip = clientIp()
  if (!registrationLimiter.isLimited(ip)) return false
  console.warn(`[CRIBAL][RATE] límite de registros alcanzado ip=${ip}`)
  return true
}

export function recordRegistration(): void {
  registrationLimiter.record(clientIp())
}
