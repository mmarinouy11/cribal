// PAG1: Mercado Pago webhook signature. The x-signature header carries
// "ts=<unix>,v1=<hex>"; v1 is HMAC-SHA256 (MP_WEBHOOK_SECRET) of the manifest
// "id:<data.id>;request-id:<x-request-id>;ts:<ts>;" (a part whose value is
// missing is left out; data.id from the query string, lowercased when it is
// alphanumeric). Pure, constant-time comparison.

import { createHmac, timingSafeEqual } from 'node:crypto'

export interface SignatureInput {
  /** The x-signature header. */
  signature: string | null
  /** The x-request-id header. */
  requestId: string | null
  /** data.id from the notification URL's query string. */
  dataId: string | null
  secret: string
}

export function parseSignatureHeader(header: string | null): { ts: string; v1: string } | null {
  if (!header) return null
  let ts = ''
  let v1 = ''
  for (const part of header.split(',')) {
    const [key, ...rest] = part.split('=')
    const value = rest.join('=').trim()
    if (key.trim() === 'ts') ts = value
    if (key.trim() === 'v1') v1 = value
  }
  return ts && v1 ? { ts, v1 } : null
}

export function signatureManifest(dataId: string | null, requestId: string | null, ts: string): string {
  const id = dataId ? (/^[a-z0-9]+$/i.test(dataId) ? dataId.toLowerCase() : dataId) : null
  return `${id ? `id:${id};` : ''}${requestId ? `request-id:${requestId};` : ''}ts:${ts};`
}

export function signManifest(manifest: string, secret: string): string {
  return createHmac('sha256', secret).update(manifest).digest('hex')
}

export function verifyMpSignature(input: SignatureInput): boolean {
  if (!input.secret) return false
  const parsed = parseSignatureHeader(input.signature)
  if (!parsed) return false
  const expected = signManifest(signatureManifest(input.dataId, input.requestId, parsed.ts), input.secret)
  const a = Buffer.from(expected, 'utf8')
  const b = Buffer.from(parsed.v1.toLowerCase(), 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}
