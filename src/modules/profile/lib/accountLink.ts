export type AccountLink = 'same' | 'different' | 'unknown'

interface AccountLinkCheck {
  sessionId: string
  linkedAccountId: string
  getToken: () => Promise<string | null>
  fetchAccountId: (clerkToken: string) => Promise<string | null>
}

const checks = new Map<string, Promise<AccountLink>>()

export function checkAccountLink(check: AccountLinkCheck): Promise<AccountLink> {
  const key = `${check.sessionId}:${check.linkedAccountId}`
  const known = checks.get(key)
  if (known) return known
  const run = compare(check).then(
    (link) => {
      if (link === 'unknown') checks.delete(key)
      return link
    },
    (error: unknown) => {
      checks.delete(key)
      throw error
    },
  )
  checks.set(key, run)
  return run
}

async function compare({
  linkedAccountId,
  getToken,
  fetchAccountId,
}: AccountLinkCheck): Promise<AccountLink> {
  const clerkToken = await getToken()
  if (!clerkToken) throw new Error('Clerk session token is unavailable')
  const accountId = await fetchAccountId(clerkToken)
  if (accountId === null) return 'unknown'
  return accountId === linkedAccountId ? 'same' : 'different'
}
