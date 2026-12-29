import { Children, useCallback, useEffect, useRef, type ReactNode } from 'react'
import { Pressable, View } from 'react-native'
import Animated, {
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'
import type { Icon } from 'phosphor-react-native'

import { Text } from '@/components/base/Text'
import { useAccentColor } from '@/components/controls/accent'
import { SurfaceProvider } from '@/components/controls/surface'
import type { Surface } from '@/constants/surfaceColors'
import { interaction, theme, type ResolvedTheme } from '@/constants/theme'
import {
  useDisabledControlColors,
  useResolvedColor,
  useResolvedControlColors,
  useThemeStore,
} from '@/hooks/useTheme'
import {
  PILL_SIZES,
  TRANSPARENT,
  TUNE_ANIMATION,
  resolvePillAccentBackground,
  styles,
  usePillSelectorCtx,
  type ActiveTheme,
  type PillSelectorLabelBehavior,
  type PillSelectorSlotVisibility,
} from '@/components/controls/pillSelectorShared'

const AnimatedText = Animated.createAnimatedComponent(Text)

interface PillSelectorResolvedState {
  active: boolean
  showLabel: boolean
  collapseLabel: boolean
  showHint: boolean
}

export interface PillSelectorItemProps {
  id: string
  label: string
  icon?: Icon
  labelBehavior?: PillSelectorLabelBehavior
  badge?: ReactNode
  hint?: ReactNode
  hintVisibility?: PillSelectorSlotVisibility
  hintGap?: number
  color?: ActiveTheme
  inactiveTone?: 'dim' | 'full'
  activeWidth?: number
  inactiveWidth?: number
  testID?: string
  onPress: () => void
  children?: ReactNode
}

function slotVisible(visibility: PillSelectorSlotVisibility, active: boolean) {
  if (visibility === 'always') return true
  return visibility === 'active' ? active : !active
}

function resolveItemState({
  active,
  icon,
  labelBehavior,
  hintVisibility,
}: {
  active: boolean
  icon?: Icon
  labelBehavior?: PillSelectorLabelBehavior
  hintVisibility: PillSelectorSlotVisibility
}): PillSelectorResolvedState {
  const resolvedLabelBehavior = labelBehavior ?? 'active-only'
  const collapseLabel = resolvedLabelBehavior === 'active-only' && icon != null
  return {
    active,
    collapseLabel,
    showLabel: resolvedLabelBehavior !== 'icon-only' && (!collapseLabel || active),
    showHint: slotVisible(hintVisibility, active),
  }
}

interface PillSelectorItemContentProps extends PillSelectorResolvedState {
  label: string
  icon?: Icon
  accentColor: string
  inactiveAccent: string
  hint?: ReactNode
  hintGap: number
  badge?: ReactNode
  labelStyle: object
}

function PillSelectorItemContent({
  label,
  icon: IconComp,
  active,
  collapseLabel,
  showLabel,
  showHint,
  accentColor,
  inactiveAccent,
  hint,
  hintGap,
  badge,
  labelStyle,
}: PillSelectorItemContentProps) {
  const { size } = usePillSelectorCtx()
  const sizeStyle = size === 'lg' ? { fontSize: 14 } : null
  const textStateStyle = active
    ? { color: accentColor, fontWeight: '800' as const }
    : { color: inactiveAccent }

  return (
    <>
      {IconComp ? (
        <IconComp
          size={size === 'lg' ? 20 : collapseLabel ? 18 : 14}
          color={active ? accentColor : inactiveAccent}
          weight={active ? 'fill' : 'duotone'}
        />
      ) : null}
      {collapseLabel ? (
        <AnimatedText
          style={[styles.pillText, sizeStyle, textStateStyle, labelStyle]}
          numberOfLines={1}
        >
          {label}
        </AnimatedText>
      ) : showLabel ? (
        <Text style={[styles.pillText, sizeStyle, textStateStyle]} numberOfLines={1}>
          {label}
        </Text>
      ) : null}
      {hint && showHint ? <View style={[styles.hint, { marginLeft: hintGap }]}>{hint}</View> : null}
      {badge}
    </>
  )
}

function resolveStaticItemWidth({
  labelBehavior,
  showFullLabel,
  dynamicWidth,
  requestedActiveWidth,
  activeWidth,
}: {
  labelBehavior?: PillSelectorLabelBehavior
  showFullLabel: boolean
  dynamicWidth: boolean
  requestedActiveWidth?: number
  activeWidth: number
}) {
  if (labelBehavior === 'icon-only') return activeWidth
  if (showFullLabel) return dynamicWidth ? requestedActiveWidth : activeWidth
  return undefined
}

function resolveFrameColors({
  showFullLabel,
  useLightTabs,
  contained,
  controlBackground,
  controlBorder,
  activeBackground,
  accentBorder,
}: {
  showFullLabel: boolean
  useLightTabs: boolean
  contained: boolean
  controlBackground: string
  controlBorder: string
  activeBackground: string
  accentBorder: string
}) {
  if (showFullLabel) {
    return {
      inactiveBg: TRANSPARENT,
      activeBg: TRANSPARENT,
      inactiveBorder: TRANSPARENT,
      activeBorder: TRANSPARENT,
    }
  }
  const transparentInactive = useLightTabs || contained
  return {
    inactiveBg: transparentInactive ? TRANSPARENT : controlBackground,
    activeBg: activeBackground,
    inactiveBorder: transparentInactive ? TRANSPARENT : controlBorder,
    activeBorder: accentBorder,
  }
}

function usePillItemColors({
  color,
  inactiveTone,
  accentTabs,
  appearance,
  disabled,
}: {
  color: ActiveTheme | undefined
  inactiveTone: 'dim' | 'full'
  accentTabs: boolean
  appearance: ResolvedTheme
  disabled: boolean
}) {
  const disabledColors = useDisabledControlColors()
  const control = useResolvedControlColors()
  const accentToken = color?.color ?? theme.palette.green.color
  const accentBorder = useResolvedColor(color?.border ?? theme.palette.green.border)
  const coloredBackground = resolvePillAccentBackground(accentToken, appearance)
  const accentColor = useAccentColor(accentToken, 'text', 'control')
  const neutralAccent = useAccentColor(accentToken, 'text', 'neutral')
  const dimmedAccent = inactiveTone === 'full' ? accentColor : theme.alpha(accentColor, 0.6)
  const inactiveAccent = accentTabs && appearance === 'light' ? neutralAccent : dimmedAccent
  if (disabled) {
    return {
      accentBorder: disabledColors.border,
      activeBackground: disabledColors.background,
      accentColor: disabledColors.foreground,
      inactiveAccent: disabledColors.foregroundDim,
    }
  }
  return {
    accentBorder,
    activeBackground: accentTabs ? coloredBackground : control.backgroundPressed,
    accentColor,
    inactiveAccent,
  }
}

export function PillSelectorItem({
  id,
  label,
  icon: IconComp,
  labelBehavior,
  badge,
  hint,
  hintVisibility = 'inactive',
  hintGap = 2,
  color,
  inactiveTone = 'dim',
  activeWidth: requestedActiveWidth,
  inactiveWidth: requestedInactiveWidth,
  testID,
  onPress,
  children,
}: PillSelectorItemProps) {
  const control = useResolvedControlColors()
  const resolvedTheme = useThemeStore((state) => state.resolvedTheme)
  const {
    disabled,
    activeId,
    contained,
    showFullLabel,
    dynamicWidth,
    onItemLayout,
    variant,
    size,
    openMenu,
    closeMenu,
  } = usePillSelectorCtx()
  const activeWidth = requestedActiveWidth ?? PILL_SIZES[size].activeWidth
  const inactiveWidth = requestedInactiveWidth ?? PILL_SIZES[size].inactiveWidth
  const useLightTabs = variant === 'lightTabs' && resolvedTheme === 'light'
  const pillRef = useRef<View>(null)
  const active = id === activeId
  const resolved = resolveItemState({
    active,
    icon: IconComp,
    labelBehavior: showFullLabel && labelBehavior !== 'icon-only' ? 'always' : labelBehavior,
    hintVisibility,
  })
  const { accentBorder, activeBackground, accentColor, inactiveAccent } = usePillItemColors({
    color,
    inactiveTone,
    accentTabs: variant === 'lightTabs',
    appearance: resolvedTheme,
    disabled,
  })
  const activeProgress = useSharedValue(active ? 1 : 0)
  const labelProgress = useSharedValue(resolved.showLabel ? 1 : 0)

  useEffect(() => {
    activeProgress.value = withTiming(active ? 1 : 0, TUNE_ANIMATION)
  }, [active, activeProgress])

  useEffect(() => {
    labelProgress.value = withTiming(resolved.showLabel ? 1 : 0, TUNE_ANIMATION)
  }, [labelProgress, resolved.showLabel])

  const staticWidth = resolveStaticItemWidth({
    labelBehavior,
    showFullLabel,
    dynamicWidth,
    requestedActiveWidth,
    activeWidth,
  })
  const frameColors = resolveFrameColors({
    showFullLabel,
    useLightTabs,
    contained,
    controlBackground: control.background,
    controlBorder: control.border,
    activeBackground,
    accentBorder,
  })

  const frameStyle = useAnimatedStyle(
    () => ({
      width:
        staticWidth !== undefined
          ? staticWidth
          : resolved.collapseLabel
            ? inactiveWidth + (activeWidth - inactiveWidth) * activeProgress.value
            : undefined,
      backgroundColor: interpolateColor(
        activeProgress.value,
        [0, 1],
        [frameColors.inactiveBg, frameColors.activeBg],
      ),
      borderColor: interpolateColor(
        activeProgress.value,
        [0, 1],
        [frameColors.inactiveBorder, frameColors.activeBorder],
      ),
    }),
    [
      staticWidth,
      activeWidth,
      resolved.collapseLabel,
      inactiveWidth,
      frameColors.inactiveBg,
      frameColors.activeBg,
      frameColors.inactiveBorder,
      frameColors.activeBorder,
    ],
  )
  const labelStyle = useAnimatedStyle(
    () => ({
      opacity: labelProgress.value,
      maxWidth: activeWidth * labelProgress.value,
      marginLeft: (IconComp ? 6 : 0) * labelProgress.value,
    }),
    [IconComp, activeWidth],
  )

  const menuItems = Children.toArray(children).filter(Boolean)
  const hasMenu = menuItems.length > 0
  const longPressedRef = useRef(false)

  const handleLongPress = useCallback(() => {
    if (!hasMenu) return
    longPressedRef.current = true
    const menuContent = <View style={styles.menu}>{menuItems}</View>
    openMenu(id, pillRef, menuContent)
  }, [id, menuItems, hasMenu, openMenu])

  const itemSurface: Surface = useLightTabs && !active ? 'neutral' : 'control'

  return (
    <Animated.View
      ref={pillRef}
      onLayout={
        dynamicWidth
          ? (event) => {
              const { x, width } = event.nativeEvent.layout
              onItemLayout(id, x, width)
            }
          : undefined
      }
      style={[
        styles.pill,
        dynamicWidth && styles.dynamicPill,
        resolved.collapseLabel && styles.iconPill,
        resolved.collapseLabel && { maxWidth: activeWidth },
        contained && styles.containedPill,
        useLightTabs && styles.lightTabPill,
        frameStyle,
        size === 'lg' && { height: 44, borderRadius: 22 },
      ]}
    >
      <Pressable
        testID={testID}
        disabled={disabled}
        style={[
          styles.pillPressable,
          dynamicWidth && styles.dynamicPillPressable,
          resolved.collapseLabel && styles.collapsingPillPressable,
          size === 'lg' && { height: 44 },
        ]}
        android_ripple={interaction.ripple}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ selected: active, disabled }}
        onPress={() => {
          if (longPressedRef.current) {
            longPressedRef.current = false
            return
          }
          closeMenu()
          onPress()
        }}
        onLongPress={hasMenu ? handleLongPress : undefined}
        delayLongPress={400}
      >
        <SurfaceProvider surface={itemSurface}>
          <PillSelectorItemContent
            {...resolved}
            label={label}
            icon={IconComp}
            accentColor={accentColor}
            inactiveAccent={inactiveAccent}
            hint={hint}
            hintGap={hintGap}
            badge={badge}
            labelStyle={labelStyle}
          />
        </SurfaceProvider>
      </Pressable>
    </Animated.View>
  )
}
