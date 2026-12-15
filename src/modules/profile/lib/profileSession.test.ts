import { expect, test } from 'bun:test'

import { profileSessionAction } from './profileSession'

const active = { status: 'active', expireAt: new Date(500), abandonAt: new Date(400) }

test('a profile visit waits through loading and revokes once when the session ends', () => {
  expect(profileSessionAction(null, active, false, 100)).toBe('wait')
  expect(profileSessionAction(active, undefined, false, 100)).toBe('wait')
  expect(profileSessionAction(active, null, false, 100)).toBe('revoke')
  expect(profileSessionAction(active, null, true, 100)).toBe('wait')
})

test('opening signed out or reaching either Clerk session deadline leaves the phone linked', () => {
  expect(profileSessionAction(null, null, false, 100)).toBe('leave')
  expect(profileSessionAction(active, null, false, 400)).toBe('leave')
  expect(profileSessionAction({ ...active, expireAt: new Date(200) }, null, false, 200)).toBe(
    'leave',
  )
  expect(profileSessionAction({ ...active, status: 'expired' }, null, false, 100)).toBe('leave')
})
