// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import type { DbTransaction } from '../../db/prisma'
import {
  chooseRegistrationOrganization,
  createCompanyAccount,
  DUPLICATE_EMAIL,
  STUDIO_NAME_REQUIRED,
} from '../create-company-account'

interface Call {
  model: string
  data: Record<string, unknown>
}

/** A fake transaction client that records every create, in order. */
function fakeTx(existingEmail?: string): { tx: DbTransaction; calls: Call[] } {
  const calls: Call[] = []
  const delegate = (model: string) => ({
    create: async ({ data }: { data: Record<string, unknown> }) => {
      calls.push({ model, data })
      return { id: `${model}-id` }
    },
  })
  const tx = {
    user: {
      findUnique: async ({ where }: { where: { email: string } }) =>
        where.email === existingEmail ? { id: 'existing' } : null,
      ...delegate('user'),
    },
    organization: delegate('organization'),
    companyConfig: delegate('companyConfig'),
    membership: delegate('membership'),
    companyProfile: delegate('companyProfile'),
    subscription: delegate('subscription'),
  }
  return { tx: tx as unknown as DbTransaction, calls }
}

const input = {
  email: 'ana@rr.uy',
  userName: 'Ana',
  passwordHash: 'hash',
  company: { companyName: 'RR Etiquetas', notificationEmails: ['ana@rr.uy'] },
}

test('registration creates org EMPRESA, linked company, USER, OWNER membership and profile', async () => {
  const { tx, calls } = fakeTx()
  const ids = await createCompanyAccount(tx, input)

  assert.deepEqual(
    calls.map((c) => c.model),
    ['organization', 'subscription', 'companyConfig', 'user', 'membership', 'companyProfile']
  )
  const [org, subscription, company, user, membership, profile] = calls
  assert.equal(subscription.data.plan, 'EMPRESA') // 14-day trial (rules.test.ts)
  assert.equal(subscription.data.status, 'TRIALING')
  assert.deepEqual(org.data, { name: 'RR Etiquetas', kind: 'EMPRESA' })
  assert.equal(company.data.organizationId, 'organization-id')
  assert.equal(company.data.companyName, 'RR Etiquetas')
  assert.deepEqual(user.data, {
    email: 'ana@rr.uy',
    name: 'Ana',
    passwordHash: 'hash',
    companyId: 'companyConfig-id',
    role: 'USER', // platform role unchanged; the org role lives on Membership
  })
  assert.deepEqual(membership.data, {
    userId: 'user-id',
    organizationId: 'organization-id',
    role: 'OWNER',
    scope: 'ALL',
  })
  assert.deepEqual(profile.data, { companyId: 'companyConfig-id', legalName: null, rut: null })
  assert.deepEqual(ids, {
    organizationId: 'organization-id',
    companyId: 'companyConfig-id',
    userId: 'user-id',
  })
})

test('a duplicate email aborts before anything is written', async () => {
  const { tx, calls } = fakeTx('ana@rr.uy')
  await assert.rejects(createCompanyAccount(tx, input), new Error(DUPLICATE_EMAIL))
  assert.equal(calls.length, 0)
})

// ---------------------------------------------------------------------------
// Organization kind / name by plan (landing v3)
// ---------------------------------------------------------------------------

test('plan=socio: SOCIO organization named after the studio (company = first client)', () => {
  assert.deepEqual(chooseRegistrationOrganization('socio', '  Estudio Pérez  ', 'RR Etiquetas'), {
    ok: true,
    organization: { kind: 'SOCIO', name: 'Estudio Pérez' },
  })
})

test('plan=socio without a studio name is refused', () => {
  for (const name of [undefined, '', '   ']) {
    assert.deepEqual(chooseRegistrationOrganization('socio', name, 'RR Etiquetas'), {
      ok: false,
      error: STUDIO_NAME_REQUIRED,
    })
  }
})

test('plan=empresa or no plan: EMPRESA organization named after the company', () => {
  for (const plan of ['empresa', null] as const) {
    assert.deepEqual(chooseRegistrationOrganization(plan, 'ignored', ' RR Etiquetas '), {
      ok: true,
      organization: { kind: 'EMPRESA', name: 'RR Etiquetas' },
    })
  }
})

test('createCompanyAccount creates the chosen SOCIO organization, company as its first client', async () => {
  const { tx, calls } = fakeTx()
  await createCompanyAccount(tx, { ...input, organization: { kind: 'SOCIO', name: 'Estudio Pérez' } })
  const [org, subscription, company, , membership] = calls
  assert.deepEqual(org.data, { name: 'Estudio Pérez', kind: 'SOCIO' })
  assert.equal(subscription.data.plan, 'SOCIO')
  assert.equal(subscription.data.status, 'TRIALING')
  assert.equal(company.data.companyName, 'RR Etiquetas')
  assert.equal(company.data.organizationId, 'organization-id')
  assert.equal(membership.data.role, 'OWNER')
})

test('PERFIL2: the profile is created with the razón social and RUT', async () => {
  const { tx, calls } = fakeTx()
  await createCompanyAccount(tx, { ...input, profile: { legalName: 'RR Etiquetas S.R.L.', rut: '216526000014' } })
  const profile = calls.find((c) => c.model === 'companyProfile')
  assert.deepEqual(profile?.data, { companyId: 'companyConfig-id', legalName: 'RR Etiquetas S.R.L.', rut: '216526000014' })
})
