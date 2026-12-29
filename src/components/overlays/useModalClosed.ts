import { useEffect, useState } from 'react'
import { Platform } from 'react-native'

import { createModalClosedReporter } from '@/components/overlays/modalClosedReporter'

export function useModalClosed(mounted: boolean, onClosed?: () => void) {
  const [reporter] = useState(() => createModalClosedReporter(Platform.OS === 'ios'))
  useEffect(() => reporter.listen(onClosed))
  useEffect(() => {
    reporter.setMounted(mounted)
    return reporter.cancelFallback
  }, [mounted, reporter])

  return reporter.report
}
