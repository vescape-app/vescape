import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FlatList, ScrollView } from 'react-native'
import {
  Keyboard,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native'
import { Gesture } from 'react-native-gesture-handler'
import {
  Easing as ReanimatedEasing,
  type SharedValue,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import {
  DRAWER_INITIAL_OPEN_FRACTION,
  edgeDrawerContentResizeOffset,
  edgeDrawerFocusOffset,
  edgeDrawerHasCommitted,
  edgeDrawerOpaqueFloorOffset,
  edgeDrawerDragStartsAtEdge,
  edgeDrawerRestoreOffset,
  edgeDrawerVisibleFraction,
} from '@/components/overlays/edgeDrawerDismiss'
import { createDrawerPresentation } from '@/components/overlays/drawerPresentation'
import { useDrawerScrollEnd } from '@/components/overlays/edgeDrawerScrollEnd'
import { useDrawerScrollAnimation } from '@/components/overlays/edgeDrawerScrollAnimation'
import { useModalClosed } from '@/components/overlays/useModalClosed'

const DRAWER_OPEN_DURATION = 200
const DRAWER_CLOSE_DURATION = 170
const PENDING_CLOSE_REVEAL_INTERVAL_MS = 100
const DRAWER_BOTTOM_CONTENT_PADDING = 32

export interface EdgeDrawerDismissalOptions {
  visible: boolean
  opensFromTop: boolean
  initialFocusLayout?: { offset: number; height: number }
  virtualized?: boolean
  autoScrollOnContentExpand: boolean
  openFully?: boolean
  contentPageKey?: string
  beforeClose?: () => Promise<boolean>
  onRequestClose: () => void
  onClosed?: () => void
}

/* eslint-disable react-hooks/immutability */
export function useEdgeDrawerDismissal({
  visible,
  opensFromTop,
  initialFocusLayout,
  virtualized = false,
  autoScrollOnContentExpand,
  openFully = false,
  contentPageKey,
  beforeClose,
  onRequestClose,
  onClosed,
}: EdgeDrawerDismissalOptions) {
  const insets = useSafeAreaInsets()
  const { height } = useWindowDimensions()
  const [mounted, setMounted] = useState(false)
  const checkingClose = useRef(false)
  const hiddenByGesture = useRef(false)
  const latest = useRef({ visible, onRequestClose })
  useEffect(() => {
    latest.current = { visible, onRequestClose }
  })
  const [dismissRange, setDismissRange] = useState(0)
  const [keyboardInset, setKeyboardInset] = useDrawerKeyboardInset(mounted)
  const scrollRef = useRef<ScrollView | FlatList<unknown>>(null)
  const positionedRef = useRef(false)
  const openingScrollPendingRef = useRef(false)
  const indexedFocusAppliedRef = useRef(false)
  const [presentation] = useState(createDrawerPresentation)
  const pendingReveal = useRef<ReturnType<typeof setInterval>>(undefined)
  useEffect(() => () => clearInterval(pendingReveal.current), [])
  const dismissRangeRef = useRef(0)
  const previousContentHeightRef = useRef(0)
  const scrollOffsetRef = useRef(0)
  const previousContentPageKeyRef = useRef(contentPageKey)
  const pinContentStartRef = useRef(false)
  const scrollOffset = useSharedValue(0)
  const presence = useSharedValue(0)
  const dismissArmed = useSharedValue(false)
  const openingScrollTarget = useSharedValue(-1)
  const dismissTriggered = useSharedValue(false)
  const animatedDismissRange = useSharedValue(1)
  const nativeScrollGesture = useMemo(() => Gesture.Native(), [])
  const {
    dragFromEdge,
    dragging,
    flingGuard,
    chromeDrag,
    restoreTargetRef,
    userScrollRef,
    resetGestures,
    handleScrollBeginDrag,
  } = useDismissGestures(openingScrollTarget, dismissRangeRef, height, opensFromTop)
  const scrollToOffset = useDrawerScrollToOffset(scrollRef, userScrollRef)

  const animateOpen = useDrawerOpenAnimation(presence)
  const scrollToContentStart = useCallback(
    (range: number) => {
      const contentStart = Math.min(scrollOffsetRef.current, height - insets.top)
      const offset = opensFromTop
        ? 0
        : Math.min(range, Math.max(contentStart, edgeDrawerRestoreOffset(range, height, false)))
      scrollOffsetRef.current = offset
      scrollOffset.value = offset
      requestAnimationFrame(() => scrollToOffset(offset, false))
    },
    [height, insets.top, opensFromTop, scrollOffset, scrollToOffset],
  )

  useEffect(() => {
    if (previousContentPageKeyRef.current === contentPageKey) return
    previousContentPageKeyRef.current = contentPageKey
    if (!mounted || contentPageKey === undefined) return
    pinContentStartRef.current = true
    scrollToContentStart(dismissRangeRef.current)
  }, [contentPageKey, mounted, scrollToContentStart])

  useEffect(() => {
    if (!visible) return

    const reset = () => {
      setMounted(true)
      setDismissRange(0)
      dismissRangeRef.current = 0
      positionedRef.current = false
      openingScrollPendingRef.current = false
      indexedFocusAppliedRef.current = false
      previousContentHeightRef.current = 0
      setKeyboardInset(0)
      scrollOffsetRef.current = 0
      pinContentStartRef.current = false
      scrollOffset.value = 0
      dismissArmed.value = false
      openingScrollTarget.value = -1
      presence.value = 0
    }

    checkingClose.current = false
    hiddenByGesture.current = false
    dismissTriggered.value = false
    resetGestures()
    if (presentation.open() === 'resume') {
      scrollToContentStart(dismissRangeRef.current)
      animateOpen()
    } else {
      reset()
    }
  }, [
    animateOpen,
    dismissArmed,
    dismissTriggered,
    presence,
    presentation,
    openingScrollTarget,
    resetGestures,
    scrollOffset,
    scrollToContentStart,
    setKeyboardInset,
    visible,
  ])

  const startOpen = useCallback(() => {
    if (!presentation.nativeShown() || !latest.current.visible) return
    animateOpen()
    requestAnimationFrame(() => {
      if (positionedRef.current) scrollToOffset(scrollOffsetRef.current, false)
    })
  }, [animateOpen, presentation, scrollToOffset])

  const finishClose = useCallback(() => {
    if (latest.current.visible) return
    presentation.closed()
    setMounted(false)
  }, [presentation])
  const reportClosed = useModalClosed(mounted, onClosed)

  const closing = !visible && mounted

  const bringIntoView = useCallback(() => {
    hiddenByGesture.current = false
    resetGestures()
    scrollToContentStart(dismissRangeRef.current)
    dismissTriggered.value = false
  }, [dismissTriggered, resetGestures, scrollToContentStart])

  const bringIntoViewIfHidden = useCallback(() => {
    if (!latest.current.visible || dragging.value) return
    const visibleFraction = edgeDrawerVisibleFraction({
      offset: scrollOffset.value,
      range: dismissRangeRef.current,
      height,
      opensFromTop,
    })
    if (dismissTriggered.value || edgeDrawerHasCommitted(visibleFraction)) bringIntoView()
  }, [bringIntoView, dismissTriggered, dragging, height, opensFromTop, scrollOffset])

  const requestClose = useCallback(async () => {
    if (checkingClose.current || !latest.current.visible) return
    if (beforeClose) {
      checkingClose.current = true
      Keyboard.dismiss()
      let accepted = false
      pendingReveal.current = setInterval(bringIntoViewIfHidden, PENDING_CLOSE_REVEAL_INTERVAL_MS)
      try {
        accepted = await beforeClose()
      } finally {
        clearInterval(pendingReveal.current)
        if (!accepted) {
          checkingClose.current = false
          bringIntoView()
        }
      }
      if (!accepted) return
    }
    latest.current.onRequestClose()
  }, [beforeClose, bringIntoView, bringIntoViewIfHidden])
  const close = useCallback(() => {
    void requestClose()
  }, [requestClose])
  const closeHidden = useCallback(() => {
    hiddenByGesture.current = true
    close()
  }, [close])
  const finishOpeningScroll = useCallback(() => {
    openingScrollPendingRef.current = false
  }, [])

  useEffect(() => {
    if (!closing) return

    presence.value = withTiming(
      0,
      {
        duration: hiddenByGesture.current ? 0 : DRAWER_CLOSE_DURATION,
        easing: ReanimatedEasing.in(ReanimatedEasing.quad),
      },
      (finished) => {
        if (finished) scheduleOnRN(finishClose)
      },
    )
  }, [closing, finishClose, presence])

  const restoreFullyVisible = useCallback(() => {
    const target = edgeDrawerRestoreOffset(dismissRangeRef.current, height, opensFromTop)
    if (restoreTargetRef.current === target || Math.abs(scrollOffsetRef.current - target) <= 1)
      return
    restoreTargetRef.current = target
    scrollToOffset(target, true)
  }, [height, opensFromTop, restoreTargetRef, scrollToOffset])

  const { scrollHandler, backdropStyle, presenceStyle } = useDrawerScrollAnimation({
    openingScrollTarget,
    scrollOffset,
    dismissArmed,
    dismissTriggered,
    dragFromEdge,
    dragging,
    flingGuard,
    chromeDrag,
    restoreFullyVisible,
    animatedDismissRange,
    height,
    opensFromTop,
    presence,
    close,
    finishOpeningScroll,
  })

  const handleContentSizeChange = useCallback(
    (_contentWidth: number, contentHeight: number) => {
      const previousRange = dismissRangeRef.current
      const range = Math.max(1, contentHeight - height)
      const previousContentHeight = previousContentHeightRef.current
      previousContentHeightRef.current = contentHeight
      setDismissRange(range)
      dismissRangeRef.current = range
      animatedDismissRange.value = range
      if (!positionedRef.current) {
        positionedRef.current = true
        const initialOpenOffset = Math.min(
          range,
          openFully ? height - insets.top : height * DRAWER_INITIAL_OPEN_FRACTION,
        )
        const focus = initialFocusLayout
        const initialOffset = focus
          ? edgeDrawerFocusOffset({
              offset: focus.offset,
              itemHeight: focus.height,
              range,
              height,
              opensFromTop,
            })
          : opensFromTop
            ? 0
            : initialOpenOffset
        openingScrollTarget.value = initialOffset > 0 ? initialOffset : -1
        openingScrollPendingRef.current = initialOffset > 0
        scrollOffsetRef.current = initialOffset
        scrollOffset.value = initialOffset
        requestAnimationFrame(() => {
          if (!indexedFocusAppliedRef.current) {
            if (focus) indexedFocusAppliedRef.current = true
            scrollToOffset(scrollOffsetRef.current, false)
          }
          if (!openingScrollPendingRef.current) dismissArmed.value = true
        })
        return
      }

      if (pinContentStartRef.current) {
        scrollToContentStart(range)
        return
      }

      const pinsToOwnEdge =
        !virtualized && !opensFromTop && range !== previousRange && !initialFocusLayout
      const liveOffset = openingScrollPendingRef.current
        ? scrollOffsetRef.current
        : scrollOffset.value
      const resize = { offset: liveOffset, range, previousRange, height }
      const pinnedOffset = resizedOffset(resize, pinsToOwnEdge, opensFromTop)
      if (pinsToOwnEdge || pinnedOffset !== liveOffset) {
        scrollOffsetRef.current = pinnedOffset
        scrollOffset.value = pinnedOffset
        if (openingScrollPendingRef.current) openingScrollTarget.value = pinnedOffset
        requestAnimationFrame(() => scrollToOffset(scrollOffsetRef.current, false))
        return
      }

      if (autoScrollOnContentExpand && contentHeight > previousContentHeight) {
        const addedHeight = contentHeight - previousContentHeight
        const targetOffset = opensFromTop
          ? Math.min(range, scrollOffsetRef.current + addedHeight)
          : range
        requestAnimationFrame(() => {
          scrollToOffset(targetOffset, true)
        })
      }
    },
    [
      animatedDismissRange,
      autoScrollOnContentExpand,
      dismissArmed,
      height,
      initialFocusLayout,
      insets.top,
      openFully,
      virtualized,
      opensFromTop,
      openingScrollTarget,
      scrollOffset,
      scrollToOffset,
      scrollToContentStart,
    ],
  )

  const focusOffset = initialFocusLayout?.offset
  const focusHeight = initialFocusLayout?.height
  useEffect(() => {
    if (
      !visible ||
      !mounted ||
      !positionedRef.current ||
      indexedFocusAppliedRef.current ||
      focusOffset == null ||
      focusHeight == null
    )
      return
    const frame = requestAnimationFrame(() => {
      if (dismissRangeRef.current < focusOffset + focusHeight / 2 - height / 2) return
      const target = edgeDrawerFocusOffset({
        offset: focusOffset,
        itemHeight: focusHeight,
        range: dismissRangeRef.current,
        height,
        opensFromTop,
      })
      indexedFocusAppliedRef.current = true
      scrollOffsetRef.current = target
      if (openingScrollPendingRef.current) openingScrollTarget.value = target
      scrollOffset.value = target
      scrollToOffset(target, false)
    })
    return () => cancelAnimationFrame(frame)
  }, [
    visible,
    mounted,
    dismissRange,
    focusOffset,
    focusHeight,
    height,
    opensFromTop,
    openingScrollTarget,
    scrollOffset,
    scrollToOffset,
  ])

  const { handleScrollEnd, handleScrollEndDrag } = useDrawerScrollEnd({
    closing,
    dismissRange,
    height,
    opensFromTop,
    scrollOffsetRef,
    pinContentStartRef,
    restoreTargetRef,
    userScrollRef,
    dragFromEdge,
    dragging,
    flingGuard,
    close,
    closeHidden,
    restoreFullyVisible,
  })

  return {
    mounted,
    closing,
    reportClosed,
    scrollRef,
    nativeScrollGesture,
    backdropStyle,
    presenceStyle,
    edgePadding: opensFromTop
      ? insets.top
      : insets.bottom + DRAWER_BOTTOM_CONTENT_PADDING + keyboardInset,
    close,
    startOpen,
    scrollHandler,
    handleContentSizeChange,
    handleScrollEnd,
    handleScrollEndDrag,
    handleScrollBeginDrag,
    chromeDrag,
    dismissTriggered,
    scrollOffset,
    animatedDismissRange,
    dismissAreaHeight: height,
  }
}

function resizedOffset(
  resize: { offset: number; range: number; previousRange: number; height: number },
  pinsToOwnEdge: boolean,
  opensFromTop: boolean,
) {
  if (pinsToOwnEdge) return edgeDrawerContentResizeOffset(resize)
  if (!opensFromTop && resize.range > resize.previousRange) {
    return edgeDrawerOpaqueFloorOffset(resize)
  }
  return resize.offset
}

function useDismissGestures(
  openingScrollTarget: SharedValue<number>,
  dismissRangeRef: React.RefObject<number>,
  height: number,
  opensFromTop: boolean,
) {
  const dragFromEdge = useSharedValue(true)
  const dragging = useSharedValue(false)
  const flingGuard = useSharedValue(false)
  const chromeDrag = useSharedValue(0)
  const userScrollRef = useRef(false)
  const restoreTargetRef = useRef<number | null>(null)
  const resetGestures = useCallback(() => {
    restoreTargetRef.current = null
    userScrollRef.current = false
    dragging.value = false
    dragFromEdge.value = true
    flingGuard.value = false
    chromeDrag.value = 0
  }, [chromeDrag, dragFromEdge, dragging, flingGuard])
  const handleScrollBeginDrag = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      openingScrollTarget.value = -1
      restoreTargetRef.current = null
      userScrollRef.current = true
      dragging.value = true
      flingGuard.value = false
      dragFromEdge.value = edgeDrawerDragStartsAtEdge({
        offset: event.nativeEvent.contentOffset.y,
        range: dismissRangeRef.current,
        height,
        opensFromTop,
      })
    },
    [
      dismissRangeRef,
      dragFromEdge,
      dragging,
      flingGuard,
      height,
      openingScrollTarget,
      opensFromTop,
    ],
  )
  return {
    dragFromEdge,
    dragging,
    flingGuard,
    chromeDrag,
    restoreTargetRef,
    userScrollRef,
    resetGestures,
    handleScrollBeginDrag,
  }
}

function useDrawerKeyboardInset(mounted: boolean) {
  const [keyboardInset, setKeyboardInset] = useState(0)
  useEffect(() => {
    if (!mounted) return
    const showSubscription = Keyboard.addListener('keyboardDidShow', (event) => {
      setKeyboardInset(event.endCoordinates.height)
    })
    const hideSubscription = Keyboard.addListener('keyboardDidHide', () => {
      setKeyboardInset(0)
    })
    return () => {
      showSubscription.remove()
      hideSubscription.remove()
    }
  }, [mounted])
  return [keyboardInset, setKeyboardInset] as const
}

function useDrawerOpenAnimation(presence: SharedValue<number>) {
  return useCallback(() => {
    presence.value = withTiming(1, {
      duration: DRAWER_OPEN_DURATION,
      easing: ReanimatedEasing.out(ReanimatedEasing.quad),
    })
  }, [presence])
}

function useDrawerScrollToOffset(
  scrollRef: React.RefObject<ScrollView | FlatList | null>,
  userScrollRef: React.RefObject<boolean>,
) {
  const scrollToOffset = useCallback(
    (y: number, animated: boolean) => {
      const scroll = scrollRef.current
      if (!scroll) return
      userScrollRef.current = false
      if ('scrollToOffset' in scroll) scroll.scrollToOffset({ offset: y, animated })
      else scroll.scrollTo({ y, animated })
    },
    [scrollRef, userScrollRef],
  )
  return scrollToOffset
}
/* eslint-enable react-hooks/immutability */
