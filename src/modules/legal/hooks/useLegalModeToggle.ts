import { useCallback, useState } from 'react'

import { errorMessage } from '@/helpers/error'
import { useLegalModeStore } from '@/modules/legal/store/legalModeStore'

export function useLegalModeToggle(boardId: string | null) {
  const setEnabled = useLegalModeStore((state) => state.setEnabled)
  const [error, setError] = useState({ message: '', visible: false })

  const setLegalMode = useCallback(
    (enabled: boolean) => {
      if (!boardId) return
      void setEnabled(boardId, enabled).catch((cause: unknown) => {
        setError({ message: errorMessage(cause, 'Could not change Legal Mode.'), visible: true })
      })
    },
    [boardId, setEnabled],
  )
  const dismissError = useCallback(
    () => setError((current) => ({ ...current, visible: false })),
    [],
  )

  return {
    setLegalMode,
    errorModal: {
      visible: error.visible,
      title: 'Legal Mode unavailable',
      message: error.message,
      variant: 'danger' as const,
      dismissLabel: 'Close',
      onDismiss: dismissError,
    },
  }
}
