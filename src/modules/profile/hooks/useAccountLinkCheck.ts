import { useAuth } from '@clerk/expo'
import { useCallback } from 'react'

import { SERVER_URL } from '@/config/server'
import { checkAccountLink, type AccountLink } from '@/modules/profile/lib/accountLink'
import { fetchAccountId } from '@/modules/profile/lib/deviceAuth'
import { installedAppVersion } from '@/modules/profile/lib/installedAppVersion'

export function useAccountLinkCheck(): (linkedAccountId: string) => Promise<AccountLink> {
  const { getToken, sessionId } = useAuth({ treatPendingAsSignedOut: false })
  return useCallback(
    async (linkedAccountId) => {
      if (!sessionId) throw new Error('Clerk session is unavailable')
      return checkAccountLink({
        sessionId,
        linkedAccountId,
        getToken,
        fetchAccountId: (clerkToken) =>
          fetchAccountId({ serverUrl: SERVER_URL, clerkToken, appVersion: installedAppVersion() }),
      })
    },
    [getToken, sessionId],
  )
}
