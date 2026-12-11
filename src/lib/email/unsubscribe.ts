import { createHmac, timingSafeEqual } from 'crypto'
import { getSiteUrl } from '@/lib/site-url'
import { getEmailReplyTo } from './sender'

// Signed, stateless unsubscribe tokens (HMAC-SHA256 over the payload) — no DB
// token table. The token says who/what to unsubscribe; the signature proves it
// was issued by us, so /baja can act on it without a prior lookup.

export type UnsubscribeTarget =
  | { t: 'newsletter'; email: string }
  | { t: 'digest'; companyId: string; email: string }
  /** A consolidated e-mail (the morning one) covering several companies: leave all of them. */
  | { t: 'digests'; companyIds: string[]; email: string }

/**
 * Remove one recipient from a notification list, case-insensitively. Pure and
 * idempotent: an address that is not present leaves the list unchanged.
 */
export function removeEmailFromList(list: string[], email: string): string[] {
  const target = email.trim().toLowerCase()
  return list.filter((e) => e.trim().toLowerCase() !== target)
}

function secret(): string {
  // NEXTAUTH_SECRET is always set in production (NextAuth needs it); fall back to
  // CRON_SECRET so a misconfigured env fails closed rather than using a constant.
  return process.env.NEXTAUTH_SECRET || process.env.CRON_SECRET || ''
}

function b64url(buf: Buffer): string {
  return buf.toString('base64url')
}

function sign(payloadB64: string, key: string): string {
  return b64url(createHmac('sha256', key).update(payloadB64).digest())
}

let warnedNoSecret = false

/** Build a signed token for an unsubscribe target (HMAC-SHA256 with the server secret). */
export function signUnsubscribeToken(target: UnsubscribeTarget): string {
  const key = secret()
  if (!key && !warnedNoSecret) {
    // Never verifiable (verify refuses an empty key): the link would not work.
    warnedNoSecret = true
    console.error('[CRIBAL][EMAIL] NEXTAUTH_SECRET / CRON_SECRET no definidos: los enlaces de baja no van a funcionar')
  }
  const payloadB64 = b64url(Buffer.from(JSON.stringify(target), 'utf8'))
  return `${payloadB64}.${sign(payloadB64, key)}`
}

function isTarget(value: unknown): value is UnsubscribeTarget {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  if (v.t === 'newsletter') return typeof v.email === 'string' && v.email.length > 0
  if (v.t === 'digests') {
    return (
      Array.isArray(v.companyIds) &&
      v.companyIds.length > 0 &&
      v.companyIds.every((id) => typeof id === 'string' && id.length > 0) &&
      typeof v.email === 'string' &&
      v.email.length > 0
    )
  }
  if (v.t === 'digest') {
    return (
      typeof v.companyId === 'string' &&
      v.companyId.length > 0 &&
      typeof v.email === 'string' &&
      v.email.length > 0
    )
  }
  return false
}

/** Verify a token's signature and shape; returns the target or null. */
export function verifyUnsubscribeToken(token: string): UnsubscribeTarget | null {
  const key = secret()
  if (!key || !token) return null
  const dot = token.indexOf('.')
  if (dot <= 0) return null
  const payloadB64 = token.slice(0, dot)
  const providedSig = token.slice(dot + 1)
  const expectedSig = sign(payloadB64, key)

  const a = Buffer.from(providedSig)
  const b = Buffer.from(expectedSig)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null

  try {
    const parsed: unknown = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'))
    return isTarget(parsed) ? parsed : null
  } catch {
    return null
  }
}

/** The public one-click URL for a target. */
export function unsubscribeUrl(target: UnsubscribeTarget): string {
  return `${getSiteUrl()}/baja?token=${encodeURIComponent(signUnsubscribeToken(target))}`
}

/**
 * RFC 8058 one-click unsubscribe headers: the https URL (clients POST to it) and
 * a mailto to the Reply-To address when configured.
 */
export function unsubscribeHeaders(target: UnsubscribeTarget): Record<string, string> {
  const url = unsubscribeUrl(target)
  const mailto = getEmailReplyTo()
  const listUnsub = mailto
    ? `<${url}>, <mailto:${mailto}?subject=baja>`
    : `<${url}>`
  return {
    'List-Unsubscribe': listUnsub,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  }
}
