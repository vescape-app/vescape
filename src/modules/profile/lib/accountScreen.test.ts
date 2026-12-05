import { expect, test } from 'bun:test'

import { accountScreenView } from './accountScreen'

test('a linked device shows the account even when the Clerk session is gone', () => {
  expect(accountScreenView({ clerkLoaded: true, clerkSignedIn: false, deviceLinked: true })).toBe(
    'account',
  )
  expect(accountScreenView({ clerkLoaded: false, clerkSignedIn: false, deviceLinked: true })).toBe(
    'account',
  )
})

test('a Clerk session without a device link still shows the account', () => {
  expect(accountScreenView({ clerkLoaded: true, clerkSignedIn: true, deviceLinked: false })).toBe(
    'account',
  )
})

test('no account renders an explicit signed-out state instead of leaving', () => {
  expect(accountScreenView({ clerkLoaded: true, clerkSignedIn: false, deviceLinked: false })).toBe(
    'signed-out',
  )
  expect(accountScreenView({ clerkLoaded: false, clerkSignedIn: false, deviceLinked: false })).toBe(
    'loading',
  )
})
