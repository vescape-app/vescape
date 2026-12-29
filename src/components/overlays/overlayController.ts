export interface OverlayState<T> {
  visible: boolean
  value: T | null
}

export function createOverlayController<T>() {
  let state: OverlayState<T> = { visible: false, value: null }
  let exiting = false
  let afterClosed: (() => void) | null = null
  const listeners = new Set<() => void>()

  const update = (next: OverlayState<T>) => {
    state = next
    listeners.forEach((listener) => listener())
  }
  const close = () => {
    if (!state.visible) return
    exiting = true
    update({ ...state, visible: false })
  }

  return {
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
        afterClosed = null
      }
    },
    open: (value: T) => {
      exiting = false
      afterClosed = null
      update({ visible: true, value })
    },
    close,
    closeThen: (action: () => void) => {
      if (!state.visible && !exiting) {
        action()
        return
      }
      afterClosed = action
      close()
    },
    onClosed: () => {
      if (!exiting) return
      exiting = false
      const action = afterClosed
      afterClosed = null
      update({ visible: false, value: null })
      action?.()
    },
  }
}
