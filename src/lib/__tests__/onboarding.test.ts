// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { RegistrationStatus } from '@prisma/client'
import { onboardingBannerState } from '../onboarding'

const complete = { capabilities: ['etiquetas'], relevantKeywords: ['etiquetas autoadhesivas'] }

test('a new (pending) company shows the welcome banner', () => {
  const state = onboardingBannerState({ registrationStatus: RegistrationStatus.PENDING, ...complete })
  assert.deepEqual(state, { mode: 'welcome', missingFields: [] })
})

test('an ACTIVE company with a complete profile shows no banner', () => {
  const state = onboardingBannerState({ registrationStatus: RegistrationStatus.ACTIVE, ...complete })
  assert.equal(state, null)
})

test('an ACTIVE company with an incomplete profile shows the incomplete banner', () => {
  const state = onboardingBannerState({
    registrationStatus: RegistrationStatus.ACTIVE,
    capabilities: [],
    relevantKeywords: ['etiquetas'],
  })
  assert.deepEqual(state, { mode: 'incomplete', missingFields: ['capacidades'] })
})
