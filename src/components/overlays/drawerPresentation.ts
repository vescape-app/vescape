export function createDrawerPresentation() {
  let mounted = false
  let shown = false

  return {
    open(): 'mount' | 'resume' {
      if (mounted && shown) return 'resume'
      mounted = true
      shown = false
      return 'mount'
    },
    nativeShown() {
      if (!mounted || shown) return false
      shown = true
      return true
    },
    closed() {
      mounted = false
      shown = false
    },
  }
}
