import { useCallback, useRef } from 'react'
import type { ScrollView } from 'react-native'

const LINK_STEP_ROW_HEIGHT = 76

export function useLinkTimelineAutoScroll() {
  const scrollRef = useRef<ScrollView>(null)

  const onActiveStepIndexChange = useCallback((index: number) => {
    requestAnimationFrame(() => {
      const scroll = scrollRef.current
      if (!scroll) return
      if (index < 0) {
        scroll.scrollToEnd({ animated: true })
        return
      }
      scroll.scrollTo({
        y: Math.max(0, index * LINK_STEP_ROW_HEIGHT - LINK_STEP_ROW_HEIGHT),
        animated: true,
      })
    })
  }, [])

  return { scrollRef, onActiveStepIndexChange }
}
