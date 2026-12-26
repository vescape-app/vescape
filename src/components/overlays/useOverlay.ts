import { useState, useSyncExternalStore } from 'react'

import { createOverlayController } from '@/components/overlays/overlayController'

export function useOverlay<T = void>() {
  const [controller] = useState(() => createOverlayController<T>())
  const { visible, value } = useSyncExternalStore(controller.subscribe, controller.getState)
  const { open, close, closeThen, onClosed } = controller
  return {
    visible,
    value,
    open,
    close,
    closeThen,
    props: { visible, onRequestClose: close, onClosed },
  }
}

export type Overlay<T = void> = ReturnType<typeof useOverlay<T>>
