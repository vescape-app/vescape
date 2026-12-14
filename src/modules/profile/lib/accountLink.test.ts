import { describe, expect, mock, test } from 'bun:test'

import { checkAccountLink } from './accountLink'

const getToken = async () => 'clerk-token'

describe('Clerk login against the linked Account', () => {
  test('tells the linked Account from another one', async () => {
    const fetchAccountId = async () => 'account-a'
    expect(
      await checkAccountLink({
        sessionId: 'compare',
        linkedAccountId: 'account-a',
        getToken,
        fetchAccountId,
      }),
    ).toBe('same')
    expect(
      await checkAccountLink({
        sessionId: 'compare',
        linkedAccountId: 'account-b',
        getToken,
        fetchAccountId,
      }),
    ).toBe('different')
  })

  test('concurrent and later checks of one login share a single request', async () => {
    const fetchAccountId = mock(async () => 'account-a')
    const check = { sessionId: 'shared', linkedAccountId: 'account-a', getToken, fetchAccountId }
    await Promise.all([checkAccountLink(check), checkAccountLink(check)])
    await checkAccountLink(check)
    expect(fetchAccountId).toHaveBeenCalledTimes(1)
  })

  test('a failed or unanswered check is asked again instead of being remembered', async () => {
    const answers: (() => string | null)[] = [
      () => {
        throw new Error('offline')
      },
      () => null,
      () => 'account-b',
    ]
    const check = {
      sessionId: 'retry',
      linkedAccountId: 'account-a',
      getToken,
      fetchAccountId: async () => answers.shift()!(),
    }
    await expect(checkAccountLink(check)).rejects.toThrow('offline')
    expect(await checkAccountLink(check)).toBe('unknown')
    expect(await checkAccountLink(check)).toBe('different')
  })
})
