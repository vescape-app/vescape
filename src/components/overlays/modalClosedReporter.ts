export const NATIVE_DISMISS_TIMEOUT_MS = 500

export function createModalClosedReporter(waitsForNative: boolean) {
  let onClosed: (() => void) | undefined
  let mounted = false
  let owed = false
  let fallback: ReturnType<typeof setTimeout> | undefined

  const cancelFallback = () => clearTimeout(fallback)
  const report = () => {
    if (mounted || !owed) return
    owed = false
    cancelFallback()
    onClosed?.()
  }

  return {
    listen(listener: (() => void) | undefined) {
      onClosed = listener
    },
    setMounted(next: boolean) {
      mounted = next
      cancelFallback()
      if (next) owed = true
      else if (!waitsForNative) report()
      else if (owed) fallback = setTimeout(report, NATIVE_DISMISS_TIMEOUT_MS)
    },
    report,
    cancelFallback,
  }
}
