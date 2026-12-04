// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ACCESS_MESSAGES,
  ActionError,
  fail,
  NotFoundError,
  ok,
  runAction,
  toActionFailure,
} from '../action-result'
import { ForbiddenError, UnauthorizedError } from '../errors'

test('access errors map to typed Spanish results', () => {
  assert.deepEqual(toActionFailure(new ForbiddenError()), {
    ok: false,
    code: 'FORBIDDEN',
    message: 'No tenés acceso a esta empresa.',
  })
  assert.deepEqual(toActionFailure(new UnauthorizedError()), {
    ok: false,
    code: 'UNAUTHORIZED',
    message: 'Tu sesión venció, volvé a entrar.',
  })
  assert.deepEqual(toActionFailure(new NotFoundError()), {
    ok: false,
    code: 'NOT_FOUND',
    message: ACCESS_MESSAGES.NOT_FOUND,
  })
})

test('access messages are fixed, never the thrown text', () => {
  assert.equal(toActionFailure(new ForbiddenError('internal detail'))?.message, ACCESS_MESSAGES.FORBIDDEN)
  assert.equal(toActionFailure(new UnauthorizedError('No autorizado'))?.message, ACCESS_MESSAGES.UNAUTHORIZED)
})

test('business errors keep their code and Spanish message', () => {
  assert.deepEqual(toActionFailure(new ActionError('INVALID', 'No se puede desestimar en este estado')), {
    ok: false,
    code: 'INVALID',
    message: 'No se puede desestimar en este estado',
  })
  assert.equal(toActionFailure(new NotFoundError('No encontramos ese nicho.'))?.message, 'No encontramos ese nicho.')
})

test('unexpected errors are not mapped', () => {
  assert.equal(toActionFailure(new Error('boom')), null)
  assert.equal(toActionFailure('boom'), null)
})

test('runAction: success wraps the value', async () => {
  assert.deepEqual(await runAction(async () => 42), { ok: true, data: 42 })
  assert.deepEqual(await runAction(async () => undefined), ok())
})

test('runAction: a ForbiddenError becomes a result, not a throw', async () => {
  const result = await runAction(async () => {
    throw new ForbiddenError()
  })
  assert.deepEqual(result, fail('FORBIDDEN'))
})

test('runAction: unexpected errors (and Next redirects) are rethrown', async () => {
  await assert.rejects(
    runAction(async () => {
      throw new Error('boom')
    }),
    /boom/
  )
  const redirect = Object.assign(new Error('NEXT_REDIRECT'), { digest: 'NEXT_REDIRECT;replace;/login' })
  await assert.rejects(
    runAction(async () => {
      throw redirect
    }),
    (e) => e === redirect
  )
})
