/* eslint-disable react-hooks/immutability */
import { Children, isValidElement, useEffect, useRef, type ReactNode } from 'react'
import {
  interpolateColor,
  scrollTo,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type AnimatedRef,
  type SharedValue,
} from 'react-native-reanimated'
import type Animated from 'react-native-reanimated'

import type { PillSelectorItemProps } from '@/components/controls/PillSelectorItem'
import {
  PILL_SIZES,
  resolvePillAccentBackground,
  TUNE_ANIMATION,
  type ActiveTheme,
} from '@/components/controls/pillSelectorShared'
import { resolveAdaptiveColor, theme, type ResolvedTheme } from '@/constants/theme'

export interface PillTabMetric {
  id: string
  x: number
  width: number
  background: string
  border: string
}

export function resolveTabHighlightColors(
  color: ActiveTheme | undefined,
  accentTabs: boolean,
  appearance: ResolvedTheme,
  controlBorder: string,
): { background: string; border: string } {
  const background = accentTabs
    ? resolvePillAccentBackground(color?.color ?? theme.palette.green.color, appearance)
    : resolveAdaptiveColor(color?.bg ?? theme.palette.green.bg, appearance)
  const border =
    accentTabs && appearance === 'light'
      ? controlBorder
      : resolveAdaptiveColor(color?.border ?? theme.palette.green.border, appearance)
  return { background, border }
}

export function resolveTabMetrics({
  children,
  gap,
  contained,
  size,
  dynamicWidth,
  itemLayouts,
  accentTabs,
  appearance,
  controlBorder,
}: {
  children: ReactNode
  gap: number
  contained: boolean
  size: 'md' | 'lg'
  dynamicWidth: boolean
  itemLayouts: Record<string, { x: number; width: number }>
  accentTabs: boolean
  appearance: ResolvedTheme
  controlBorder: string
}): PillTabMetric[] {
  const metrics: PillTabMetric[] = []
  let staticX = contained ? 1 : 16
  for (const child of Children.toArray(children).filter(Boolean)) {
    if (!isValidElement<PillSelectorItemProps>(child) || !child.props.id) {
      staticX += 36 + gap
      continue
    }
    const staticWidth = child.props.activeWidth ?? PILL_SIZES[size].activeWidth
    const measured = dynamicWidth ? itemLayouts[child.props.id] : undefined
    const x = dynamicWidth ? (measured?.x ?? 0) : staticX
    const width = dynamicWidth ? (measured?.width ?? 0) : staticWidth
    const { background, border } = resolveTabHighlightColors(
      child.props.color,
      accentTabs,
      appearance,
      controlBorder,
    )
    metrics.push({ id: child.props.id, x, width, background, border })
    staticX += staticWidth + gap
  }
  return metrics
}

export function useAnimatedPillHighlight(
  highlight: { x: number; width: number },
  colors: { background: string; border: string },
  reducedMotion: boolean,
  progress?: SharedValue<number>,
  metricsSV?: SharedValue<PillTabMetric[]>,
) {
  const didMeasure = useRef(highlight.width > 0)
  const highlightX = useSharedValue(highlight.x)
  const highlightWidth = useSharedValue(highlight.width)
  const highlightBackground = useSharedValue(colors.background)
  const highlightBorder = useSharedValue(colors.border)

  useEffect(() => {
    if (progress || !highlight.width) return
    if (!didMeasure.current || reducedMotion) {
      highlightX.value = highlight.x
      highlightWidth.value = highlight.width
      didMeasure.current = true
      return
    }
    highlightX.value = withTiming(highlight.x, TUNE_ANIMATION)
    highlightWidth.value = withTiming(highlight.width, TUNE_ANIMATION)
  }, [highlight.width, highlight.x, highlightWidth, highlightX, progress, reducedMotion])

  useEffect(() => {
    if (progress) return
    if (!didMeasure.current || reducedMotion) {
      highlightBackground.value = colors.background
      highlightBorder.value = colors.border
      return
    }
    highlightBackground.value = withTiming(colors.background, TUNE_ANIMATION)
    highlightBorder.value = withTiming(colors.border, TUNE_ANIMATION)
  }, [
    colors.background,
    colors.border,
    highlightBackground,
    highlightBorder,
    progress,
    reducedMotion,
  ])

  return useAnimatedStyle(() => {
    if (progress && metricsSV) {
      const metrics = metricsSV.value
      const count = metrics.length
      if (count === 0) return { left: 0, width: 0, opacity: 0 }
      const p = Math.max(0, Math.min(count - 1, progress.value))
      const i0 = Math.floor(p)
      const i1 = Math.min(count - 1, i0 + 1)
      const t = p - i0
      const m0 = metrics[i0]
      const m1 = metrics[i1]
      if (!m0 || m0.width <= 0) return { left: 0, width: 0, opacity: 0 }
      if (!m1 || m1.width <= 0 || i0 === i1) {
        return {
          left: m0.x,
          width: m0.width,
          opacity: 1,
          backgroundColor: m0.background,
          borderColor: m0.border,
        }
      }
      return {
        left: m0.x + (m1.x - m0.x) * t,
        width: m0.width + (m1.width - m0.width) * t,
        opacity: 1,
        backgroundColor: interpolateColor(t, [0, 1], [m0.background, m1.background]),
        borderColor: interpolateColor(t, [0, 1], [m0.border, m1.border]),
      }
    }
    return {
      left: highlightX.value,
      width: highlightWidth.value,
      opacity: highlightWidth.value > 0 ? 1 : 0,
      backgroundColor: highlightBackground.value,
      borderColor: highlightBorder.value,
    }
  })
}

export function useCenterActiveScroll({
  scrollRef,
  enabled,
  viewportWidth,
  contentWidth,
  highlight,
  reducedMotion,
  progress,
  metricsSV,
}: {
  scrollRef: AnimatedRef<Animated.ScrollView>
  enabled: boolean
  viewportWidth: number
  contentWidth: number
  highlight: { x: number; width: number }
  reducedMotion: boolean
  progress?: SharedValue<number>
  metricsSV: SharedValue<PillTabMetric[]>
}) {
  const didCenter = useRef(false)
  const viewportWidthSV = useSharedValue(viewportWidth)
  const contentWidthSV = useSharedValue(contentWidth)

  useEffect(() => {
    viewportWidthSV.value = viewportWidth
  }, [viewportWidth, viewportWidthSV])

  useEffect(() => {
    contentWidthSV.value = contentWidth
  }, [contentWidth, contentWidthSV])

  useEffect(() => {
    if (progress || !enabled || !viewportWidth || !contentWidth || !highlight.width) return
    const x = Math.max(
      0,
      Math.min(highlight.x + highlight.width / 2 - viewportWidth / 2, contentWidth - viewportWidth),
    )
    scrollRef.current?.scrollTo({ x, animated: didCenter.current && !reducedMotion })
    didCenter.current = true
  }, [
    scrollRef,
    enabled,
    viewportWidth,
    contentWidth,
    highlight.x,
    highlight.width,
    reducedMotion,
    progress,
  ])

  const progressEnabled = enabled && progress != null

  useAnimatedReaction(
    () => {
      if (!progressEnabled || !progress) return null
      const metrics = metricsSV.value
      const vw = viewportWidthSV.value
      const cw = contentWidthSV.value
      if (!metrics.length || vw <= 0 || cw <= vw) return null
      const p = Math.max(0, Math.min(metrics.length - 1, progress.value))
      const i0 = Math.floor(p)
      const i1 = Math.min(metrics.length - 1, i0 + 1)
      const t = p - i0
      const m0 = metrics[i0]
      const m1 = metrics[i1]
      if (!m0 || m0.width <= 0) return null
      const center0 = m0.x + m0.width / 2
      const center = m1 && m1.width > 0 ? center0 + (m1.x + m1.width / 2 - center0) * t : center0
      return Math.max(0, Math.min(center - vw / 2, cw - vw))
    },
    (targetX, prevX) => {
      if (targetX == null || targetX === prevX) return
      scrollTo(scrollRef, targetX, 0, false)
    },
    [progressEnabled, progress],
  )
}
