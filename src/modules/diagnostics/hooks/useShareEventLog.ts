import { useCallback, useState } from 'react'

import { shareEventLog } from '@/modules/diagnostics/lib/shareEventLog'

export function useShareEventLog(appVersion: string) {
  const [sharing, setSharing] = useState(false)
  const [shareError, setShareError] = useState<string | null>(null)

  const share = useCallback(async () => {
    setSharing(true)
    setShareError(null)
    try {
      await shareEventLog(appVersion)
    } catch (cause) {
      setShareError(cause instanceof Error ? cause.message : 'Could not share the event log')
    } finally {
      setSharing(false)
    }
  }, [appVersion])

  return { share, sharing, shareError }
}
