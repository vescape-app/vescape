/* eslint-disable react-hooks/immutability */
import { memo, useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react'
import { StyleSheet, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'

const SNAP_SPRING = {
  damping: 26,
  stiffness: 290,
  mass: 0.85,
  overshootClamping: true,
} as const

const JUMP_TIMING = {
  duration: 240,
  easing: Easing.out(Easing.cubic),
} as const

const EDGE_RESISTANCE = 0.28
const SWIPE_DISTANCE_THRESHOLD = 0.28
const SWIPE_VELOCITY_THRESHOLD = 420

interface BoardConfigPagerPageProps {
  tabIndex: number
  isActive: boolean
  scrollProgress: SharedValue<number>
  pageWidthSV: SharedValue<number>
  jumpFromSV: SharedValue<number>
  jumpToSV: SharedValue<number>
  children: ReactNode
}

const BoardConfigPagerPage = memo(function BoardConfigPagerPage({
  tabIndex,
  isActive,
  scrollProgress,
  pageWidthSV,
  jumpFromSV,
  jumpToSV,
  children,
}: BoardConfigPagerPageProps) {
  const animatedStyle = useAnimatedStyle(() => {
    const width = pageWidthSV.value
    if (width <= 0) {
      return {
        transform: [{ translateX: 0 }],
        opacity: isActive ? 1 : 0,
      }
    }

    const from = jumpFromSV.value
    const to = jumpToSV.value
    let tx: number

    if (from >= 0 && to >= 0 && from !== to) {
      const span = to - from
      const u = Math.max(0, Math.min(1, (scrollProgress.value - from) / span))
      const dir = span > 0 ? 1 : -1
      if (tabIndex === from) {
        tx = -dir * u * width
      } else if (tabIndex === to) {
        tx = dir * (1 - u) * width
      } else {
        return {
          transform: [{ translateX: width }],
          opacity: 0,
        }
      }
    } else {
      tx = (tabIndex - scrollProgress.value) * width
    }

    const visible = Math.abs(tx) < width
    return {
      transform: [{ translateX: visible ? tx : width }],
      opacity: visible ? 1 : 0,
    }
  }, [isActive, tabIndex])

  return (
    <Animated.View
      style={[styles.page, isActive ? styles.activePage : styles.inactivePage, animatedStyle]}
      pointerEvents={isActive ? 'auto' : 'none'}
      accessibilityElementsHidden={!isActive}
      importantForAccessibility={isActive ? 'auto' : 'no-hide-descendants'}
    >
      {children}
    </Animated.View>
  )
})

export interface BoardConfigPagerProps {
  tabIds: ReadonlyArray<string>
  activeTabId: string
  mountedTabIds: ReadonlyArray<string>
  scrollProgress: SharedValue<number>
  onSelectTabId: (tabId: string) => void
  renderTab: (tabId: string) => ReactNode
}

export function BoardConfigPager({
  tabIds,
  activeTabId,
  mountedTabIds,
  scrollProgress,
  onSelectTabId,
  renderTab,
}: BoardConfigPagerProps) {
  const { width: windowWidth } = useWindowDimensions()
  const reducedMotion = useReducedMotion()
  const activeIndex = Math.max(0, tabIds.indexOf(activeTabId))
  const tabCount = tabIds.length

  const pageWidthSV = useSharedValue(windowWidth)
  const activeIndexSV = useSharedValue(activeIndex)
  const tabCountSV = useSharedValue(tabCount)
  const draggingSV = useSharedValue(false)
  const dragStartProgressSV = useSharedValue(activeIndex)
  const jumpFromSV = useSharedValue(-1)
  const jumpToSV = useSharedValue(-1)

  const prevTabIdRef = useRef(activeTabId)
  const swipeTargetTabIdRef = useRef<string | null>(null)
  const tabIdsRef = useRef(tabIds)
  tabIdsRef.current = tabIds

  useEffect(() => {
    activeIndexSV.value = activeIndex
  }, [activeIndex, activeIndexSV])

  useEffect(() => {
    tabCountSV.value = tabCount
  }, [tabCount, tabCountSV])

  useEffect(() => {
    const prevTabId = prevTabIdRef.current
    prevTabIdRef.current = activeTabId

    if (swipeTargetTabIdRef.current === activeTabId) {
      swipeTargetTabIdRef.current = null
      return
    }
    swipeTargetTabIdRef.current = null

    if (prevTabId === activeTabId) {
      jumpFromSV.value = -1
      jumpToSV.value = -1
      scrollProgress.value = activeIndex
      return
    }

    if (reducedMotion) {
      jumpFromSV.value = -1
      jumpToSV.value = -1
      scrollProgress.value = activeIndex
      return
    }

    const fromIndex = Math.round(scrollProgress.value)
    if (Math.abs(activeIndex - fromIndex) > 1) {
      jumpFromSV.value = fromIndex
      jumpToSV.value = activeIndex
      scrollProgress.value = withTiming(activeIndex, JUMP_TIMING, (finished) => {
        if (finished) {
          jumpFromSV.value = -1
          jumpToSV.value = -1
        }
      })
      return
    }

    jumpFromSV.value = -1
    jumpToSV.value = -1
    scrollProgress.value = withSpring(activeIndex, SNAP_SPRING)
  }, [activeIndex, activeTabId, jumpFromSV, jumpToSV, reducedMotion, scrollProgress])

  const commitSwipeIndex = useCallback(
    (nextIndex: number) => {
      const nextTabId = tabIdsRef.current[nextIndex]
      if (!nextTabId) return
      swipeTargetTabIdRef.current = nextTabId
      onSelectTabId(nextTabId)
    },
    [onSelectTabId],
  )

  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const nextWidth = event.nativeEvent.layout.width
      if (nextWidth > 0) pageWidthSV.value = nextWidth
    },
    [pageWidthSV],
  )

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(tabCount > 1)
        .activeOffsetX([-14, 14])
        .failOffsetY([-10, 10])
        .onStart(() => {
          cancelAnimation(scrollProgress)
          jumpFromSV.value = -1
          jumpToSV.value = -1
          dragStartProgressSV.value = scrollProgress.value
          draggingSV.value = true
        })
        .onUpdate((event) => {
          const width = pageWidthSV.value
          const maxIndex = Math.max(0, tabCountSV.value - 1)
          if (width <= 0) return
          const raw = dragStartProgressSV.value - event.translationX / width
          if (raw < 0) {
            scrollProgress.value = raw * EDGE_RESISTANCE
          } else if (raw > maxIndex) {
            scrollProgress.value = maxIndex + (raw - maxIndex) * EDGE_RESISTANCE
          } else {
            scrollProgress.value = raw
          }
        })
        .onEnd((event) => {
          draggingSV.value = false
          const width = pageWidthSV.value
          const maxIndex = Math.max(0, tabCountSV.value - 1)
          const baseIndex = Math.max(0, Math.min(maxIndex, Math.round(dragStartProgressSV.value)))
          const distanceDelta = width > 0 ? -event.translationX / width : 0
          const velocity = -event.velocityX

          let target = baseIndex
          if (velocity > SWIPE_VELOCITY_THRESHOLD || distanceDelta > SWIPE_DISTANCE_THRESHOLD) {
            target = Math.min(maxIndex, baseIndex + 1)
          } else if (
            velocity < -SWIPE_VELOCITY_THRESHOLD ||
            distanceDelta < -SWIPE_DISTANCE_THRESHOLD
          ) {
            target = Math.max(0, baseIndex - 1)
          }

          if (reducedMotion) {
            scrollProgress.value = target
          } else {
            const pageVelocity = width > 0 ? Math.max(-8, Math.min(8, velocity / width)) : 0
            scrollProgress.value = withSpring(target, { ...SNAP_SPRING, velocity: pageVelocity })
          }

          if (target !== activeIndexSV.value) {
            scheduleOnRN(commitSwipeIndex, target)
          }
        })
        .onFinalize((_event, success) => {
          if (!success && draggingSV.value) {
            draggingSV.value = false
            const target = activeIndexSV.value
            scrollProgress.value = reducedMotion ? target : withSpring(target, SNAP_SPRING)
          }
        }),
    [
      activeIndexSV,
      commitSwipeIndex,
      dragStartProgressSV,
      draggingSV,
      jumpFromSV,
      jumpToSV,
      pageWidthSV,
      reducedMotion,
      scrollProgress,
      tabCount,
      tabCountSV,
    ],
  )

  return (
    <GestureDetector gesture={panGesture}>
      <View style={styles.viewport} collapsable={false} onLayout={handleLayout}>
        {mountedTabIds.map((tabId) => {
          const tabIndex = tabIds.indexOf(tabId)
          if (tabIndex < 0) return null
          return (
            <BoardConfigPagerPage
              key={tabId}
              tabIndex={tabIndex}
              isActive={tabId === activeTabId}
              scrollProgress={scrollProgress}
              pageWidthSV={pageWidthSV}
              jumpFromSV={jumpFromSV}
              jumpToSV={jumpToSV}
            >
              {renderTab(tabId)}
            </BoardConfigPagerPage>
          )
        })}
      </View>
    </GestureDetector>
  )
}

const styles = StyleSheet.create({
  viewport: {
    flexGrow: 1,
    marginHorizontal: -16,
  },
  page: {
    paddingHorizontal: 16,
  },
  activePage: {
    zIndex: 1,
  },
  inactivePage: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
})
