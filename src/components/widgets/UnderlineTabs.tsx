import { useEffect, useState, type ReactNode } from 'react'
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'
import type { Icon } from 'phosphor-react-native'
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'

import { Text } from '@/components/base/Text'
import { theme, type ThemeColor } from '@/constants/theme'
import { useResolvedColor, useResolvedNeutralColors } from '@/hooks/useTheme'

export interface UnderlineTab<T extends string> {
  value: T
  label: string
  icon?: Icon
  color?: ThemeColor
  dot?: ThemeColor
  badge?: ReactNode
  testID?: string
}

interface UnderlineTabsProps<T extends string> {
  tabs: UnderlineTab<T>[]
  value: T
  onChange: (value: T) => void
  bleed: number
  trailing?: ReactNode
  overlay?: ReactNode
  style?: StyleProp<ViewStyle>
}

const INDICATOR_TIMING = { duration: 250 } as const
const HEADER_HEIGHT = 52

export function UnderlineTabs<T extends string>({
  tabs,
  value,
  onChange,
  bleed,
  trailing,
  overlay,
  style,
}: UnderlineTabsProps<T>) {
  const neutral = useResolvedNeutralColors()
  const reducedMotion = useReducedMotion()
  const [layouts, setLayouts] = useState<Partial<Record<T, { x: number; width: number }>>>({})
  const active = tabs.find((tab) => tab.value === value) ?? tabs[0]
  const activeLayout = layouts[active.value]
  const indicatorColor = useResolvedColor(active.color ?? theme.palette.sky.color)
  const indicatorX = useSharedValue(activeLayout?.x ?? 0)
  const indicatorWidth = useSharedValue(activeLayout?.width ?? 0)
  const covered = overlay != null

  useEffect(() => {
    if (!activeLayout) return
    const placed = indicatorWidth.value > 0
    indicatorX.value =
      placed && !reducedMotion ? withTiming(activeLayout.x, INDICATOR_TIMING) : activeLayout.x
    indicatorWidth.value =
      placed && !reducedMotion
        ? withTiming(activeLayout.width, INDICATOR_TIMING)
        : activeLayout.width
  }, [activeLayout, indicatorWidth, indicatorX, reducedMotion])

  const indicatorStyle = useAnimatedStyle(() => ({
    width: indicatorWidth.value,
    transform: [{ translateX: indicatorX.value }],
  }))

  return (
    <View
      style={[
        styles.header,
        { marginTop: -bleed, marginHorizontal: -bleed, paddingHorizontal: bleed },
        style,
      ]}
    >
      <View style={styles.tabArea}>
        <View
          accessibilityRole="tablist"
          pointerEvents={covered ? 'none' : 'auto'}
          accessibilityElementsHidden={covered}
          importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'}
          style={[styles.tabs, covered && styles.covered]}
        >
          {tabs.map((tab) => (
            <UnderlineTabItem
              key={tab.value}
              tab={tab}
              selected={tab.value === active.value}
              onPress={() => onChange(tab.value)}
              onLayout={(x, width) =>
                setLayouts((prev) => {
                  const current = prev[tab.value]
                  if (current && current.x === x && current.width === width) return prev
                  return { ...prev, [tab.value]: { x, width } }
                })
              }
            />
          ))}
          <Animated.View
            pointerEvents="none"
            style={[styles.indicator, { backgroundColor: indicatorColor }, indicatorStyle]}
          />
        </View>
        {covered ? <View style={styles.overlay}>{overlay}</View> : null}
      </View>
      {trailing}
      <View
        pointerEvents="none"
        style={[styles.divider, { backgroundColor: theme.alpha(neutral.border, 0.6) }]}
      />
    </View>
  )
}

function UnderlineTabItem<T extends string>({
  tab,
  selected,
  onPress,
  onLayout,
}: {
  tab: UnderlineTab<T>
  selected: boolean
  onPress: () => void
  onLayout: (x: number, width: number) => void
}) {
  const accent = useResolvedColor(tab.color ?? theme.palette.sky.color)
  const TabIcon = tab.icon

  return (
    <Pressable
      testID={tab.testID}
      accessibilityRole="tab"
      accessibilityLabel={tab.label}
      accessibilityState={{ selected }}
      onPress={onPress}
      onLayout={(event) => onLayout(event.nativeEvent.layout.x, event.nativeEvent.layout.width)}
      style={({ pressed }) => [styles.tab, pressed && !selected && styles.pressed]}
    >
      {TabIcon ? (
        <TabIcon size={16} color={selected ? accent : theme.neutral.textMuted} weight="duotone" />
      ) : null}
      {tab.dot ? <View style={[styles.dot, { backgroundColor: tab.dot }]} /> : null}
      <Text style={[styles.label, selected && styles.labelSelected]} numberOfLines={1}>
        {tab.label}
      </Text>
      {tab.badge}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  header: {
    height: HEADER_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  tabArea: {
    flex: 1,
    minWidth: 0,
    alignSelf: 'stretch',
  },
  tabs: {
    flex: 1,
    flexDirection: 'row',
    gap: 22,
  },
  covered: { opacity: 0 },
  overlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    justifyContent: 'center',
  },
  tab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  pressed: { opacity: 0.6 },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  label: {
    color: theme.neutral.textSecondary,
    fontSize: 14,
    fontWeight: '700',
  },
  labelSelected: {
    color: theme.neutral.textPrimary,
  },
  indicator: {
    position: 'absolute',
    left: 0,
    bottom: 0,
    height: 2,
    borderRadius: 1,
    zIndex: 1,
  },
  divider: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 1,
  },
})
