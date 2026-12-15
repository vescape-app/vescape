import { describe, expect, test } from 'bun:test'

import { exchangeDeviceToken, fetchAccountId } from './deviceAuth'

describe('Device Token exchange', () => {
  test('identifies the installed app version to the Online Capability gate', async () => {
    const requests: Request[] = []
    const fetcher = (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push(new Request(input, init))
      return Promise.resolve(
        Response.json({ accountId: 'account-1', deviceToken: 'device-token' }, { status: 201 }),
      )
    }

    await exchangeDeviceToken({
      serverUrl: 'http://localhost:3000/',
      clerkToken: 'clerk-token',
      appVersion: '0.81.3',
      fetcher,
    })

    expect(requests[0]?.headers.get('Vescape-App-Version')).toBe('0.81.3')
  })
})

describe('Account lookup for a Clerk login', () => {
  const lookup = (response: Response) =>
    fetchAccountId({
      serverUrl: 'http://x',
      clerkToken: 'clerk-token',
      appVersion: '0.81.3',
      fetcher: () => Promise.resolve(response),
    })

  test('returns the Account, and no answer for an Online-Blocked build', async () => {
    expect(await lookup(Response.json({ id: 'account-1' }))).toBe('account-1')
    expect(await lookup(new Response(null, { status: 426 }))).toBeNull()
  })

  test('rejects a failed or malformed lookup so it is never read as another Account', async () => {
    await expect(lookup(new Response(null, { status: 500 }))).rejects.toThrow('500')
    await expect(lookup(Response.json({}))).rejects.toThrow('invalid')
  })
})
