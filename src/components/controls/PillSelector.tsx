import {
  Children,
  isValidElement,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { Pressable, ScrollView, View, type StyleProp, type ViewStyle } from 'react-native'
import { PlusIcon } from 'phosphor-react-native'
import type { Icon } from 'phosphor-react-native'
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'

import { Text } from '@/components/base/Text'
import { Dropdown, useTriggerRef } from '@/components/forms/Dropdown'
import { theme } from '@/constants/theme'
import {
  useColoredAction,
  useResolvedColor,
  useResolvedControlColors,
  useResolvedNeutralColors,
  useThemeStore,
} from '@/hooks/useTheme'
import type { PillSelectorItemProps } from '@/components/controls/PillSelectorItem'
import {
  type ActiveTheme,
  PILL_SIZES,
  PillSelectorContext,
  TRANSPARENT,
  TUNE_ANIMATION,
  styles,
  usePillSelectorCtx,
} from '@/components/controls/pillSelectorShared'

export { PillSelectorItem } from '@/components/controls/PillSelectorItem'

interface MenuState {
  triggerRef: React.RefObject<View | null>
  content: ReactNode
}

interface PillSelectorProps {
  size?: 'md' | 'lg'
  activeId: string
  children: ReactNode
  centered?: boolean
  contained?: boolean
  fitContent?: boolean
  showFullLabel?: boolean
  dynamicWidth?: boolean
  centerActive?: boolean
  variant?: 'control' | 'lightTabs'
  style?: StyleProp<ViewStyle>
  contentContainerStyle?: StyleProp<ViewStyle>
}

function getFitContentWidth(
  children: ReactNode,
  activeId: string,
  gap: number,
  contained: boolean,
  showFullLabel: boolean,
  size: 'md' | 'lg',
) {
  const items = Children.toArray(children).filter(Boolean)
  const contentWidth = items.reduce<number>((width, child) => {
    if (!isValidElement<PillSelectorItemProps>(child)) return width
    const { id, labelBehavior, activeWidth, inactiveWidth, icon } = child.props
    if (!id) return width + PILL_SIZES[size].height
    if (showFullLabel || labelBehavior === 'icon-only')
      return width + (activeWidth ?? PILL_SIZES[size].activeWidth)
    const behavior = labelBehavior ?? 'active-only'
    if (behavior === 'active-only' && icon) {
      return (
        width +
        (id === activeId
          ? (activeWidth ?? PILL_SIZES[size].activeWidth)
          : (inactiveWidth ?? PILL_SIZES[size].inactiveWidth))
      )
    }
    return width + 160
  }, 0)
  const horizontalPadding = contained ? 2 : 32
  const borderWidth = contained ? 2 : 0
  return contentWidth + Math.max(0, items.length - 1) * gap + horizontalPadding + borderWidth
}

function getFullLabelHighlight(
  children: ReactNode,
  activeId: string,
  gap: number,
  contained: boolean,
  size: 'md' | 'lg',
) {
  let x = contained ? 1 : 16
  for (const child of Children.toArray(children).filter(Boolean)) {
    if (!isValidElement<PillSelectorItemProps>(child)) {
      x += 36 + gap
      continue
    }
    const width = child.props.activeWidth ?? PILL_SIZES[size].activeWidth
    if (child.props.id === activeId) return { x, width, color: child.props.color }
    x += width + gap
  }
  return { x: contained ? 1 : 16, width: 0, color: undefined }
}

function resolveFullLabelHighlight(
  children: ReactNode,
  activeId: string,
  gap: number,
  contained: boolean,
  size: 'md' | 'lg',
  dynamicWidth: boolean,
  itemLayouts: Record<string, { x: number; width: number }>,
) {
  const staticHighlight = getFullLabelHighlight(children, activeId, gap, contained, size)
  if (!dynamicWidth) return staticHighlight
  const measured = itemLayouts[activeId]
  return {
    x: measured?.x ?? 0,
    width: measured?.width ?? 0,
    color: staticHighlight.color,
  }
}

function useAnimatedPillHighlight(
  highlight: { x: number; width: number },
  colors: { background: string; border: string },
  reducedMotion: boolean,
) {
  const didMeasure = useRef(highlight.width > 0)
  const highlightX = useSharedValue(highlight.x)
  const highlightWidth = useSharedValue(highlight.width)
  const highlightBackground = useSharedValue(colors.background)
  const highlightBorder = useSharedValue(colors.border)

  useEffect(() => {
    if (!highlight.width) return
    if (!didMeasure.current || reducedMotion) {
      highlightX.value = highlight.x
      highlightWidth.value = highlight.width
      didMeasure.current = true
      return
    }
    highlightX.value = withTiming(highlight.x, TUNE_ANIMATION)
    highlightWidth.value = withTiming(highlight.width, TUNE_ANIMATION)
  }, [highlight.width, highlight.x, highlightWidth, highlightX, reducedMotion])

  useEffect(() => {
    if (!didMeasure.current || reducedMotion) {
      highlightBackground.value = colors.background
      highlightBorder.value = colors.border
      return
    }
    highlightBackground.value = withTiming(colors.background, TUNE_ANIMATION)
    highlightBorder.value = withTiming(colors.border, TUNE_ANIMATION)
  }, [colors.background, colors.border, highlightBackground, highlightBorder, reducedMotion])

  return useAnimatedStyle(() => ({
    left: highlightX.value,
    width: highlightWidth.value,
    opacity: highlightWidth.value > 0 ? 1 : 0,
    backgroundColor: highlightBackground.value,
    borderColor: highlightBorder.value,
  }))
}

function useCenterActiveScroll({
  scrollRef,
  enabled,
  viewportWidth,
  contentWidth,
  highlight,
  reducedMotion,
}: {
  scrollRef: React.RefObject<ScrollView | null>
  enabled: boolean
  viewportWidth: number
  contentWidth: number
  highlight: { x: number; width: number }
  reducedMotion: boolean
}) {
  const didCenter = useRef(false)

  useEffect(() => {
    if (!enabled || !viewportWidth || !contentWidth || !highlight.width) return
    const x = Math.max(
      0,
      Math.min(highlight.x + highlight.width / 2 - viewportWidth / 2, contentWidth - viewportWidth),
    )
    scrollRef.current?.scrollTo({ x, animated: didCenter.current && !reducedMotion })
    didCenter.current = true
  }, [scrollRef, enabled, viewportWidth, contentWidth, highlight.x, highlight.width, reducedMotion])
}

function useItemLayouts() {
  const [itemLayouts, setItemLayouts] = useState<Record<string, { x: number; width: number }>>({})
  const onItemLayout = useCallback((id: string, x: number, width: number) => {
    setItemLayouts((prev) => {
      const current = prev[id]
      if (current && Math.abs(current.x - x) < 0.5 && Math.abs(current.width - width) < 0.5) {
        return prev
      }
      return { ...prev, [id]: { x, width } }
    })
  }, [])
  return { itemLayouts, onItemLayout }
}

function buildSelectorStyles({
  contained,
  lightTabs,
  size,
  dynamicWidth,
  centered,
  neutral,
  fitContentStyle,
  style,
  contentContainerStyle,
}: {
  contained: boolean
  lightTabs: boolean
  size: 'md' | 'lg'
  dynamicWidth: boolean
  centered: boolean
  neutral: ReturnType<typeof useResolvedNeutralColors>
  fitContentStyle: { width: number } | null
  style?: StyleProp<ViewStyle>
  contentContainerStyle?: StyleProp<ViewStyle>
}) {
  return {
    container: [
      styles.container,
      contained && styles.containedContainer,
      contained &&
        lightTabs && { backgroundColor: neutral.surfaceDeep, borderColor: neutral.border },
      contained && size === 'lg' && { height: 46, borderRadius: 23 },
      fitContentStyle,
      style,
    ],
    scrollContent: [
      styles.scrollContent,
      dynamicWidth && !contained && styles.dynamicScrollContent,
      contained && styles.containedScrollContent,
      contained && size === 'lg' && { height: 44 },
      centered && styles.scrollContentCentered,
      contentContainerStyle,
    ],
  }
}

function useTabColors(variant: 'control' | 'lightTabs', color: ActiveTheme | undefined) {
  const neutral = useResolvedNeutralColors()
  const control = useResolvedControlColors()
  const appearance = useThemeStore((state) => state.resolvedTheme)
  const lightTabs = variant === 'lightTabs' && appearance === 'light'
  const coloredBackground = useColoredAction(color?.color ?? theme.palette.green.color)
  const highlightBackground = useResolvedColor(
    lightTabs ? coloredBackground : (color?.bg ?? theme.palette.green.bg),
  )
  const highlightBorder = useResolvedColor(
    lightTabs ? control.border : (color?.border ?? theme.palette.green.border),
  )
  return { neutral, lightTabs, highlightBackground, highlightBorder }
}

export function PillSelector({
  activeId,
  size = 'md',
  children,
  centered = false,
  contained = false,
  fitContent = false,
  showFullLabel = false,
  dynamicWidth = false,
  centerActive = false,
  variant = 'control',
  style,
  contentContainerStyle,
}: PillSelectorProps) {
  'use no memo'
  const [menu, setMenu] = useState<MenuState | null>(null)
  const [viewportWidth, setViewportWidth] = useState(0)
  const [contentWidth, setContentWidth] = useState(0)
  const { itemLayouts, onItemLayout } = useItemLayouts()
  const scrollRef = useRef<ScrollView>(null)
  const reducedMotion = useReducedMotion()
  const addRef = useTriggerRef()
  const scrollEnabled = viewportWidth > 0 && contentWidth > viewportWidth + 1
  const gap = contained ? 0 : dynamicWidth ? 4 : 8
  const fullLabelHighlight = resolveFullLabelHighlight(
    children,
    activeId,
    gap,
    contained,
    size,
    dynamicWidth,
    itemLayouts,
  )
  const { neutral, lightTabs, highlightBackground, highlightBorder } = useTabColors(
    variant,
    fullLabelHighlight.color,
  )
  const highlightStyle = useAnimatedPillHighlight(
    fullLabelHighlight,
    { background: highlightBackground, border: highlightBorder },
    reducedMotion,
  )

  const openMenu = useCallback(
    (_id: string, triggerRef: React.RefObject<View | null>, content: ReactNode) => {
      setMenu({ triggerRef, content })
    },
    [],
  )

  const closeMenu = useCallback(() => setMenu(null), [])

  useEffect(() => {
    if (!scrollEnabled) scrollRef.current?.scrollTo({ x: 0, animated: false })
  }, [scrollEnabled])

  useCenterActiveScroll({
    scrollRef,
    enabled: centerActive && showFullLabel && !contained,
    viewportWidth,
    contentWidth,
    highlight: fullLabelHighlight,
    reducedMotion,
  })

  const fitContentStyle =
    fitContent && !dynamicWidth
      ? {
          width: getFitContentWidth(children, activeId, gap, contained, showFullLabel, size),
        }
      : null
  const selectorStyles = buildSelectorStyles({
    contained,
    lightTabs,
    size,
    dynamicWidth,
    centered,
    neutral,
    fitContentStyle,
    style,
    contentContainerStyle,
  })

  return (
    <PillSelectorContext.Provider
      value={{
        size,
        activeId,
        openMenu,
        closeMenu,
        addRef,
        contained,
        showFullLabel,
        dynamicWidth,
        onItemLayout,
        variant,
      }}
    >
      <View style={selectorStyles.container}>
        <ScrollView
          ref={scrollRef}
          horizontal
          keyboardShouldPersistTaps="handled"
          scrollEnabled={scrollEnabled}
          bounces={scrollEnabled}
          showsHorizontalScrollIndicator={false}
          onLayout={(event) => setViewportWidth(event.nativeEvent.layout.width)}
          onContentSizeChange={(width) => setContentWidth(width)}
          contentContainerStyle={selectorStyles.scrollContent}
        >
          {showFullLabel ? (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.fullLabelHighlight,
                highlightStyle,
                size === 'lg' && { borderRadius: 21 },
              ]}
            />
          ) : null}
          {children}
        </ScrollView>

        <Dropdown
          visible={menu != null}
          triggerRef={menu?.triggerRef ?? addRef}
          onClose={closeMenu}
          matchTriggerWidth={false}
          minWidth={160}
          maxHeight={220}
        >
          {menu?.content}
        </Dropdown>
      </View>
    </PillSelectorContext.Provider>
  )
}

interface PillSelectorAddProps {
  testID?: string
  onPress: () => void
  style?: StyleProp<ViewStyle>
}

export function PillSelectorAdd({ testID, onPress, style }: PillSelectorAddProps) {
  const { addRef, contained, variant, size } = usePillSelectorCtx()
  const control = useResolvedControlColors()
  const resolvedTheme = useThemeStore((state) => state.resolvedTheme)
  const neutral = useResolvedNeutralColors()
  const useLightTabs = variant === 'lightTabs' && resolvedTheme === 'light'
  return (
    <Pressable
      ref={addRef}
      testID={testID}
      style={[
        styles.addPill,
        contained && styles.containedAddPill,
        size === 'lg' && { height: 44, width: 44, borderRadius: 22 },
        useLightTabs && {
          backgroundColor: TRANSPARENT,
          borderColor: neutral.border,
          borderWidth: 1,
          borderStyle: 'dashed',
        },
        style,
      ]}
      onPress={onPress}
    >
      <PlusIcon
        size={16}
        color={useLightTabs ? neutral.textSecondary : control.icon}
        weight="bold"
      />
    </Pressable>
  )
}

interface PillSelectorMenuItemProps {
  icon: Icon
  label: string
  testID?: string
  onPress: () => void
  danger?: boolean
  separator?: boolean
}

export function PillSelectorMenuItem({
  icon: IconComp,
  label,
  testID,
  onPress,
  danger,
  separator,
}: PillSelectorMenuItemProps) {
  const { closeMenu } = usePillSelectorCtx()
  return (
    <Pressable
      testID={testID}
      style={[styles.menuItem, separator && styles.menuItemSeparator]}
      onPress={() => {
        closeMenu()
        onPress()
      }}
    >
      <IconComp
        size={15}
        color={danger ? theme.status.error.text : theme.control.textMuted}
        weight="bold"
      />
      <Text style={[styles.menuItemText, danger && styles.menuItemTextDanger]}>{label}</Text>
    </Pressable>
  )
}

export interface PillSelectorDotProps {
  status: 'draft' | 'enabled' | 'disabled'
}

export function PillSelectorDot({ status }: PillSelectorDotProps) {
  if (status === 'draft') return <View style={styles.draftDot} />
  if (status === 'enabled') return <View style={styles.enabledDot} />
  return <View style={styles.disabledDot} />
}
