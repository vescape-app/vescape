import { useThemeStore } from '@/hooks/useTheme'
import { useAccentColor } from '@/components/controls/accent'
import { useSurfaceColors } from '@/components/controls/surface'
import {
  ArrowUpIcon,
  ArrowsClockwiseIcon,
  DeviceMobileIcon,
  NavigationArrowIcon,
} from 'phosphor-react-native'
import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated'

import {
  ExpandableCircleMenu,
  type ExpandableCircleMenuSize,
} from '@/components/controls/ExpandableCircleMenu'
import { MAP_ORIENTATION_MODES, type MapOrientationMode } from '@/modules/map/constants/mapStyles'
import { theme, type ThemeColor } from '@/constants/theme'

interface MapOrientationSelectorProps {
  activeMode: MapOrientationMode
  heading: SharedValue<number>
  expanded: boolean
  size?: ExpandableCircleMenuSize
  onToggle: () => void
  onSelect: (mode: MapOrientationMode) => void
}

export function MapOrientationSelector({
  activeMode,
  heading,
  expanded,
  size = 'md',
  onToggle,
  onSelect,
}: MapOrientationSelectorProps) {
  const light = useThemeStore((state) => state.resolvedTheme === 'light')
  const activeForeground = useAccentColor('green', 'icon', 'control')
  const inactiveLightForeground = useAccentColor('green', 'icon', 'neutral')
  const controlSurface = useSurfaceColors('control')
  const inactiveForeground = light ? inactiveLightForeground : controlSurface.icon
  const collapsedForeground = controlSurface.icon
  const iconSize = size === 'sm' ? 18 : 21
  const optionIconSize = size === 'sm' ? 17 : 20
  const freeRotateIconStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${-heading.value}deg` }],
  }))
  const options: { key: MapOrientationMode; label: string; icon: ReactNode }[] =
    MAP_ORIENTATION_MODES.map((option) => ({
      ...option,
      icon: getNavigationIcon(
        option.key,
        activeMode,
        optionIconSize,
        activeForeground,
        inactiveForeground,
      ),
    }))
  const activeIcon =
    activeMode === 'northUp' ? (
      <NorthAwareIcon heading={heading}>
        <ArrowUpIcon size={iconSize} color={collapsedForeground} weight="bold" />
      </NorthAwareIcon>
    ) : activeMode === 'gpsHeading' ? (
      <NorthAwareIcon heading={heading} rotateNorthDot>
        <ForwardNavigationIcon size={iconSize} color={collapsedForeground} />
      </NorthAwareIcon>
    ) : activeMode === 'phoneHeading' ? (
      <NorthAwareIcon heading={heading} rotateNorthDot>
        <DeviceMobileIcon size={iconSize} color={collapsedForeground} weight="bold" />
      </NorthAwareIcon>
    ) : (
      <NorthAwareIcon heading={heading} rotateNorthDot>
        <Animated.View style={freeRotateIconStyle}>
          <ArrowUpIcon size={iconSize} color={collapsedForeground} weight="bold" />
        </Animated.View>
      </NorthAwareIcon>
    )

  return (
    <ExpandableCircleMenu
      activeKey={activeMode}
      activeIcon={activeIcon}
      activeColor={theme.palette.green.color}
      activeBackground={theme.control.background}
      collapsedAccessibilityLabel={`Navigation: ${activeMode === 'northUp' ? 'North up' : activeMode === 'gpsHeading' ? 'GPS heading' : activeMode === 'phoneHeading' ? 'Compass' : 'Free rotate'}`}
      expanded={expanded}
      variant="lightTabs"
      size={size}
      options={options}
      onToggle={onToggle}
      onSelect={onSelect}
    />
  )
}

function getNavigationIcon(
  mode: MapOrientationMode,
  activeMode: MapOrientationMode,
  iconSize: number,
  activeColor: ThemeColor,
  inactiveColor: ThemeColor,
) {
  const color = activeMode === mode ? activeColor : inactiveColor
  if (mode === 'northUp') {
    return <ArrowUpIcon size={iconSize} color={color} weight="bold" />
  }
  if (mode === 'gpsHeading') {
    return <ForwardNavigationIcon size={iconSize} color={color} />
  }
  if (mode === 'phoneHeading') {
    return <DeviceMobileIcon size={iconSize} color={color} weight="bold" />
  }
  return <ArrowsClockwiseIcon size={iconSize} color={color} weight="bold" />
}

interface NorthAwareIconProps {
  children: ReactNode
  heading: SharedValue<number>
  compact?: boolean
  rotateNorthDot?: boolean
}

function NorthAwareIcon({
  children,
  heading,
  compact = false,
  rotateNorthDot = false,
}: NorthAwareIconProps) {
  const headingRotationStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotateNorthDot ? -heading.value : 0}deg` }],
  }))
  return (
    <Animated.View style={styles.northAwareIcon}>
      <Animated.View style={[styles.northDotOrbit, headingRotationStyle]}>
        <View style={[styles.northDot, compact && styles.northDotCompact]} />
      </Animated.View>
      {children}
    </Animated.View>
  )
}

function ForwardNavigationIcon({ size, color }: { size: number; color: ThemeColor }) {
  return (
    <View style={styles.forwardNavigationIcon}>
      <NavigationArrowIcon size={size} color={color} weight="fill" />
    </View>
  )
}

const styles = StyleSheet.create({
  northAwareIcon: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  northDotOrbit: {
    position: 'absolute',
    width: 32,
    height: 32,
    alignItems: 'center',
  },
  northDot: {
    position: 'absolute',
    top: 0,
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: theme.status.error.color,
  },
  northDotCompact: {
    top: 1,
    width: 4,
    height: 4,
    borderRadius: 2,
  },
  forwardNavigationIcon: {
    transform: [{ rotate: '45deg' }],
  },
})
