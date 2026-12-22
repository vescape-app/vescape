import { useCallback, useRef } from 'react'
import type { LayoutChangeEvent, ScrollView } from 'react-native'

const LINK_STEP_ROW_HEIGHT = 76

export function useLinkTimelineAutoScroll(headerHeight = 0) {
  const scrollRef = useRef<ScrollView>(null)
  const timelineTopRef = useRef(headerHeight)

  const onTimelineLayout = useCallback((event: LayoutChangeEvent) => {
    timelineTopRef.current = event.nativeEvent.layout.y
  }, [])

  const onActiveStepIndexChange = useCallback(
    (index: number) => {
      requestAnimationFrame(() => {
        const scroll = scrollRef.current
        if (!scroll) return
        if (index < 0) {
          scroll.scrollToEnd({ animated: true })
          return
        }
        const stepTop = timelineTopRef.current - headerHeight + index * LINK_STEP_ROW_HEIGHT
        scroll.scrollTo({ y: Math.max(0, stepTop - LINK_STEP_ROW_HEIGHT), animated: true })
      })
    },
    [headerHeight],
  )

  return { scrollRef, onTimelineLayout, onActiveStepIndexChange }
}
