import assert from 'node:assert/strict'
import test from 'node:test'
import { NextRequest } from 'next/server'

process.env.NEXTAUTH_SECRET = 'test-unsubscribe-secret-aaaaaaaaaaaaaaaa'
process.env.NEXT_PUBLIC_SITE_URL = 'https://cribal.uy'

import { GET, POST } from '../route'
import { signUnsubscribeToken } from '@/lib/email/unsubscribe'

// /baja never touches the database for an unsigned or altered token: 400 first.
const target = { t: 'digest' as const, companyId: 'visuar', email: 'ana@example.com' }
const [payload, sig] = signUnsubscribeToken(target).split('.')
const forged = Buffer.from(JSON.stringify({ ...target, email: 'otro@example.com' }), 'utf8').toString('base64url')
const bad = [payload, `${payload}.`, `${forged}.${sig}`, `${payload}.${sig.slice(0, -2)}xx`, '']

test('/baja rejects unsigned or altered tokens (GET and one-click POST)', async () => {
  for (const token of bad) {
    const url = `https://cribal.uy/baja?token=${encodeURIComponent(token)}`
    const get = await GET(new NextRequest(url))
    assert.equal(get.status, 400, `GET ${token}`)
    assert.match(await get.text(), /Enlace inválido/)
    const post = await POST(new NextRequest(url, { method: 'POST' }))
    assert.equal(post.status, 400, `POST ${token}`)
  }
})
