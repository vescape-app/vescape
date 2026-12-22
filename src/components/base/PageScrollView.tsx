import { useCallback, useRef, useState, type Ref } from 'react'
import {
  ScrollView,
  useWindowDimensions,
  type LayoutChangeEvent,
  type ScrollViewProps,
} from 'react-native'

import { FocusScrollProvider } from '@/components/base/focusScroll'
import { usePageScroll } from '@/components/base/usePageScroll'

interface PageScrollViewProps extends ScrollViewProps {
  ref?: Ref<ScrollView>
}

export function PageScrollView({
  contentContainerStyle,
  children,
  ref,
  onLayout,
  ...props
}: PageScrollViewProps) {
  const { headerHeight, bottomInset, scrollProps } = usePageScroll(contentContainerStyle)
  const { height: windowHeight } = useWindowDimensions()
  const [viewportHeight, setViewportHeight] = useState(windowHeight)
  const scrollRef = useRef<ScrollView>(null)

  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      setViewportHeight(event.nativeEvent.layout.height)
      onLayout?.(event)
    },
    [onLayout],
  )

  const setRef = useCallback(
    (node: ScrollView | null) => {
      scrollRef.current = node
      if (typeof ref === 'function') ref(node)
      else if (ref) ref.current = node
    },
    [ref],
  )

  return (
    <FocusScrollProvider
      scrollRef={scrollRef}
      headerHeight={headerHeight}
      bottomInset={bottomInset}
      viewportHeight={viewportHeight}
    >
      <ScrollView {...props} {...scrollProps} ref={setRef} onLayout={handleLayout}>
        {children}
      </ScrollView>
    </FocusScrollProvider>
  )
}
