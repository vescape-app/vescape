/* eslint-disable react-hooks/immutability */
import {
  memo,
  startTransition,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native'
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
const PRELOAD_NEIGHBORS_DELAY_MS = 280

const SwipeTabPagerContent = memo(function SwipeTabPagerContent({
  tabId,
  renderTab,
}: {
  tabId: string
  renderTab: (tabId: string) => ReactNode
}) {
  return renderTab(tabId)
})

interface SwipeTabPagerPageProps {
  tabId: string
  tabIndex: number
  isActive: boolean
  inFlow: boolean
  horizontalPadding: number
  progress: SharedValue<number>
  pageWidthSV: SharedValue<number>
  jumpFromSV: SharedValue<number>
  jumpToSV: SharedValue<number>
  renderTab: (tabId: string) => ReactNode
}

const SwipeTabPagerPage = memo(function SwipeTabPagerPage({
  tabId,
  tabIndex,
  isActive,
  inFlow,
  horizontalPadding,
  progress,
  pageWidthSV,
  jumpFromSV,
  jumpToSV,
  renderTab,
}: SwipeTabPagerPageProps) {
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
      const u = Math.max(0, Math.min(1, (progress.value - from) / span))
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
      tx = (tabIndex - progress.value) * width
    }

    const visible = Math.abs(tx) < width
    return {
      transform: [{ translateX: visible ? tx : width }],
      opacity: visible ? 1 : 0,
    }
  }, [isActive, tabIndex])

  return (
    <Animated.View
      style={[
        horizontalPadding > 0 ? { paddingHorizontal: horizontalPadding } : null,
        inFlow ? styles.activePage : styles.inactivePage,
        animatedStyle,
      ]}
      pointerEvents={isActive ? 'auto' : 'none'}
      accessibilityElementsHidden={!isActive}
      importantForAccessibility={isActive ? 'auto' : 'no-hide-descendants'}
    >
      <SwipeTabPagerContent tabId={tabId} renderTab={renderTab} />
    </Animated.View>
  )
})

function useMountedTabIds({
  tabIds,
  activeTabId,
  lazy,
  preloadNeighbors,
}: {
  tabIds: readonly string[]
  activeTabId: string
  lazy: boolean
  preloadNeighbors: boolean
}): readonly string[] {
  const deferredActiveTabId = useDeferredValue(activeTabId)
  const [visitedTabIds, setVisitedTabIds] = useState<string[]>(() =>
    activeTabId ? [activeTabId] : [],
  )

  useEffect(() => {
    if (!lazy || !deferredActiveTabId) return
    startTransition(() => {
      setVisitedTabIds((prev) =>
        prev.includes(deferredActiveTabId) ? prev : [...prev, deferredActiveTabId],
      )
    })
    if (!preloadNeighbors) return
    const activeIndex = tabIds.indexOf(deferredActiveTabId)
    if (activeIndex < 0) return
    const neighbors = [tabIds[activeIndex - 1], tabIds[activeIndex + 1]].filter(
      (id): id is string => Boolean(id),
    )
    if (neighbors.length === 0) return
    const timer = setTimeout(() => {
      startTransition(() => {
        setVisitedTabIds((prev) => {
          const missing = neighbors.filter((id) => !prev.includes(id))
          return missing.length > 0 ? [...prev, ...missing] : prev
        })
      })
    }, PRELOAD_NEIGHBORS_DELAY_MS)
    return () => clearTimeout(timer)
  }, [deferredActiveTabId, lazy, preloadNeighbors, tabIds])

  return useMemo(() => {
    if (!lazy) return tabIds
    if (!deferredActiveTabId) return visitedTabIds
    return visitedTabIds.includes(deferredActiveTabId)
      ? visitedTabIds
      : [...visitedTabIds, deferredActiveTabId]
  }, [deferredActiveTabId, lazy, tabIds, visitedTabIds])
}

export interface SwipeTabPagerProps {
  tabIds: readonly string[]
  activeTabId: string
  onSelectTabId: (tabId: string) => void
  renderTab: (tabId: string) => ReactNode
  progress?: SharedValue<number>
  bleedHorizontal?: number
  horizontalPadding?: number
  clipOverflow?: boolean
  lazy?: boolean
  preloadNeighbors?: boolean
  style?: StyleProp<ViewStyle>
}

export function SwipeTabPager({
  tabIds,
  activeTabId,
  onSelectTabId,
  renderTab,
  progress: externalProgress,
  bleedHorizontal = 16,
  horizontalPadding = 16,
  clipOverflow = false,
  lazy = true,
  preloadNeighbors = true,
  style,
}: SwipeTabPagerProps) {
  const reducedMotion = useReducedMotion()
  const resolvedActiveTabId = tabIds.includes(activeTabId) ? activeTabId : (tabIds[0] ?? '')
  const activeIndex = Math.max(0, tabIds.indexOf(resolvedActiveTabId))
  const tabCount = tabIds.length

  const internalProgress = useSharedValue(activeIndex)
  const progress = externalProgress ?? internalProgress
  const pageWidthSV = useSharedValue(0)
  const activeIndexSV = useSharedValue(activeIndex)
  const tabCountSV = useSharedValue(tabCount)
  const isDraggingSV = useSharedValue(false)
  const dragStartProgressSV = useSharedValue(activeIndex)
  const jumpFromSV = useSharedValue(-1)
  const jumpToSV = useSharedValue(-1)

  const prevTabIdRef = useRef(resolvedActiveTabId)
  const pendingSwipeIdsRef = useRef<string[]>([])
  const tabIdsRef = useRef(tabIds)

  const mountedTabIds = useMountedTabIds({
    tabIds,
    activeTabId: resolvedActiveTabId,
    lazy,
    preloadNeighbors,
  })

  useLayoutEffect(() => {
    tabIdsRef.current = tabIds
  }, [tabIds])

  useEffect(() => {
    activeIndexSV.value = activeIndex
  }, [activeIndex, activeIndexSV])

  useEffect(() => {
    tabCountSV.value = tabCount
  }, [tabCount, tabCountSV])

  useEffect(() => {
    const prevTabId = prevTabIdRef.current
    prevTabIdRef.current = resolvedActiveTabId

    const pendingIndex = pendingSwipeIdsRef.current.indexOf(resolvedActiveTabId)
    if (pendingIndex >= 0) {
      pendingSwipeIdsRef.current = pendingSwipeIdsRef.current.slice(pendingIndex + 1)
      return
    }
    pendingSwipeIdsRef.current = []

    if (isDraggingSV.value) return

    if (prevTabId === resolvedActiveTabId) {
      jumpFromSV.value = -1
      jumpToSV.value = -1
      progress.value = activeIndex
      return
    }

    if (reducedMotion) {
      jumpFromSV.value = -1
      jumpToSV.value = -1
      progress.value = activeIndex
      return
    }

    const fromIndex = jumpToSV.value >= 0 ? jumpToSV.value : Math.round(progress.value)
    if (jumpToSV.value >= 0) {
      progress.value = fromIndex
    }
    if (Math.abs(activeIndex - fromIndex) > 1) {
      jumpFromSV.value = fromIndex
      jumpToSV.value = activeIndex
      progress.value = withTiming(activeIndex, JUMP_TIMING, (finished) => {
        if (finished) {
          jumpFromSV.value = -1
          jumpToSV.value = -1
        }
      })
      return
    }

    jumpFromSV.value = -1
    jumpToSV.value = -1
    progress.value = withSpring(activeIndex, SNAP_SPRING)
  }, [
    activeIndex,
    isDraggingSV,
    jumpFromSV,
    jumpToSV,
    progress,
    reducedMotion,
    resolvedActiveTabId,
  ])

  const commitSwipeIndex = useCallback(
    (nextIndex: number) => {
      const nextTabId = tabIdsRef.current[nextIndex]
      if (!nextTabId) return
      pendingSwipeIdsRef.current.push(nextTabId)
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
          cancelAnimation(progress)
          if (jumpToSV.value >= 0) {
            progress.value = jumpToSV.value
          }
          jumpFromSV.value = -1
          jumpToSV.value = -1
          dragStartProgressSV.value = progress.value
          isDraggingSV.value = true
        })
        .onUpdate((event) => {
          const width = pageWidthSV.value
          const maxIndex = Math.max(0, tabCountSV.value - 1)
          if (width <= 0) return
          const raw = dragStartProgressSV.value - event.translationX / width
          if (raw < 0) {
            progress.value = raw * EDGE_RESISTANCE
          } else if (raw > maxIndex) {
            progress.value = maxIndex + (raw - maxIndex) * EDGE_RESISTANCE
          } else {
            progress.value = raw
          }
        })
        .onEnd((event, success) => {
          isDraggingSV.value = false
          if (!success) {
            const target = activeIndexSV.value
            progress.value = reducedMotion ? target : withSpring(target, SNAP_SPRING)
            return
          }

          const width = pageWidthSV.value
          const maxIndex = Math.max(0, tabCountSV.value - 1)
          const baseIndex = Math.max(0, Math.min(maxIndex, Math.round(dragStartProgressSV.value)))
          const distanceDelta = width > 0 ? -event.translationX / width : 0
          const velocity = -event.velocityX

          let target = baseIndex
          if (velocity > SWIPE_VELOCITY_THRESHOLD) {
            if (distanceDelta >= 0) target = Math.min(maxIndex, baseIndex + 1)
          } else if (velocity < -SWIPE_VELOCITY_THRESHOLD) {
            if (distanceDelta <= 0) target = Math.max(0, baseIndex - 1)
          } else if (distanceDelta > SWIPE_DISTANCE_THRESHOLD) {
            target = Math.min(maxIndex, baseIndex + 1)
          } else if (distanceDelta < -SWIPE_DISTANCE_THRESHOLD) {
            target = Math.max(0, baseIndex - 1)
          }

          if (reducedMotion) {
            progress.value = target
            if (target !== activeIndexSV.value) {
              scheduleOnRN(commitSwipeIndex, target)
            }
          } else {
            const pageVelocity = width > 0 ? Math.max(-8, Math.min(8, velocity / width)) : 0
            progress.value = withSpring(
              target,
              { ...SNAP_SPRING, velocity: pageVelocity },
              (finished) => {
                if (finished && target !== activeIndexSV.value) {
                  scheduleOnRN(commitSwipeIndex, target)
                }
              },
            )
          }
        }),
    [
      activeIndexSV,
      commitSwipeIndex,
      dragStartProgressSV,
      isDraggingSV,
      jumpFromSV,
      jumpToSV,
      pageWidthSV,
      progress,
      reducedMotion,
      tabCount,
      tabCountSV,
    ],
  )

  const flowTabId = mountedTabIds.includes(resolvedActiveTabId)
    ? resolvedActiveTabId
    : (mountedTabIds.find((id) => tabIds.includes(id)) ?? '')

  return (
    <GestureDetector gesture={panGesture}>
      <View
        style={[
          styles.viewport,
          bleedHorizontal !== 0 ? { marginHorizontal: -bleedHorizontal } : null,
          clipOverflow ? styles.clipped : null,
          style,
        ]}
        collapsable={false}
        onLayout={handleLayout}
      >
        {mountedTabIds.map((tabId) => {
          const tabIndex = tabIds.indexOf(tabId)
          if (tabIndex < 0) return null
          return (
            <SwipeTabPagerPage
              key={tabId}
              tabId={tabId}
              tabIndex={tabIndex}
              isActive={tabId === resolvedActiveTabId}
              inFlow={tabId === flowTabId}
              horizontalPadding={horizontalPadding}
              progress={progress}
              pageWidthSV={pageWidthSV}
              jumpFromSV={jumpFromSV}
              jumpToSV={jumpToSV}
              renderTab={renderTab}
            />
          )
        })}
      </View>
    </GestureDetector>
  )
}

const styles = StyleSheet.create({
  viewport: {
    flexGrow: 1,
  },
  clipped: {
    overflow: 'hidden',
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
