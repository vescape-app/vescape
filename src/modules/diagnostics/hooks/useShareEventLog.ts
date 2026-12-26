import { errorMessage } from '@/helpers/error'
import { useAsyncAction } from '@/hooks/useAsyncAction'
import { shareEventLog } from '@/modules/diagnostics/lib/shareEventLog'

export function useShareEventLog(appVersion: string) {
  const { run, pending, error } = useAsyncAction()
  const share = () =>
    run(
      () => shareEventLog(appVersion),
      (cause) => errorMessage(cause, 'Could not share the event log'),
    )

  return { share, sharing: pending, shareError: error }
}
