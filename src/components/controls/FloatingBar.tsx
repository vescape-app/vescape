import { CaretRightIcon, XIcon, type Icon } from 'phosphor-react-native'
import { useCallback, useState, type ReactNode } from 'react'
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  View,
  type TextLayoutEvent,
  type ViewStyle,
} from 'react-native'
import Animated, { type AnimatedStyle } from 'react-native-reanimated'
import { Text } from '@/components/base/Text'
import { useAccentColor } from '@/components/controls/accent'
import { SurfaceProvider } from '@/components/controls/surface'

import { interaction, theme, type ThemeColor } from '@/constants/theme'
import { useResolvedColor } from '@/hooks/useTheme'

interface FloatingBarFrameProps {
  bottomOffset?: number
  children: ReactNode
}

export interface FloatingStatusPillAction {
  kind: 'action'
  icon: Icon
  text: string
  bg: ThemeColor
  border: ThemeColor
  textColor: ThemeColor
  buttonBg: ThemeColor
  onPress: () => void
  testID?: string
}

export interface FloatingStatusPillSpinner {
  kind: 'spinner'
  icon?: Icon
  text: string
  color: ThemeColor
  onPress: () => void
  testID?: string
  cancelTestID?: string
}

export type FloatingStatusPillModel = FloatingStatusPillAction | FloatingStatusPillSpinner

const STATUS_TRANSITION = {
  transitionProperty: ['width', 'backgroundColor', 'borderColor'],
  transitionDuration: 220,
  transitionTimingFunction: 'ease-out',
} satisfies AnimatedStyle<ViewStyle>
export const FLOATING_STATUS_PILL_HEIGHT = 38
const STATUS_MIN_WIDTH = 170
const STATUS_MAX_TEXT_WIDTH = 180
const SPINNER_FIXED_WIDTH = 88
const ACTION_FIXED_WIDTH = 78

export function FloatingBarFrame({ bottomOffset = 16, children }: FloatingBarFrameProps) {
  return (
    <View style={[styles.wrapper, { bottom: bottomOffset }]} pointerEvents="box-none">
      {children}
    </View>
  )
}

export function FloatingStatusPill({ pill }: { pill: FloatingStatusPillModel }) {
  const accent = pill.kind === 'spinner' ? pill.color : pill.buttonBg
  const resolvedAccent = useAccentColor(accent, 'icon', 'control')
  const spinnerTextColor = useAccentColor(accent, 'text', 'control')
  const shellBackground = useResolvedColor(
    pill.kind === 'spinner' ? theme.control.background : pill.bg,
  )
  const shellBorder = useResolvedColor(
    pill.kind === 'spinner' ? theme.alpha(resolvedAccent, 0.3) : pill.border,
  )
  const iconBackground = theme.alpha(resolvedAccent, 0.12)
  const iconBorder = theme.alpha(resolvedAccent, 0.7)
  const [textWidth, setTextWidth] = useState(0)
  const handleTextLayout = useCallback((event: TextLayoutEvent) => {
    setTextWidth(Math.min(STATUS_MAX_TEXT_WIDTH, Math.ceil(event.nativeEvent.lines[0]?.width ?? 0)))
  }, [])
  const fixedWidth = pill.kind === 'spinner' ? SPINNER_FIXED_WIDTH : ACTION_FIXED_WIDTH
  const shellStyle = {
    width: Math.max(STATUS_MIN_WIDTH, textWidth + fixedWidth),
    backgroundColor: shellBackground,
    borderColor: shellBorder,
  }
  const iconStyle = { backgroundColor: iconBackground, borderColor: iconBorder }
  const StatusIcon = pill.icon
  const isSpinner = pill.kind === 'spinner'
  const content = (
    <Pressable
      accessibilityLabel={isSpinner ? 'Cancel' : undefined}
      style={({ pressed }) => [
        styles.pillContent,
        !isSpinner && styles.statusActionContent,
        pressed && styles.statusActionPressed,
      ]}
      android_ripple={interaction.ripple}
      onPress={pill.onPress}
      testID={isSpinner ? (pill.cancelTestID ?? pill.testID) : pill.testID}
    >
      <Animated.View style={{ ...styles.statusIcon, ...iconStyle, ...STATUS_TRANSITION }}>
        {StatusIcon ? (
          <StatusIcon size={17} color={resolvedAccent} weight="duotone" />
        ) : isSpinner ? (
          <ActivityIndicator size="small" color={resolvedAccent} />
        ) : null}
      </Animated.View>
      <Text
        style={[styles.pillText, { color: isSpinner ? spinnerTextColor : pill.textColor }]}
        numberOfLines={1}
      >
        {pill.text}
      </Text>
      {isSpinner ? (
        <View style={styles.cancelButton} pointerEvents="none">
          <XIcon size={18} color={resolvedAccent} weight="bold" />
        </View>
      ) : (
        <View style={styles.actionChevron} pointerEvents="none">
          <CaretRightIcon size={16} color={resolvedAccent} weight="bold" />
        </View>
      )}
    </Pressable>
  )

  return (
    <View style={styles.pillHost}>
      <Text
        style={styles.textMeasure}
        numberOfLines={1}
        onTextLayout={handleTextLayout}
        pointerEvents="none"
      >
        {pill.text}
      </Text>
      <Animated.View style={{ ...styles.pillShell, ...shellStyle, ...STATUS_TRANSITION }}>
        <SurfaceProvider surface="control">{content}</SurfaceProvider>
      </Animated.View>
    </View>
  )
}

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 30,
    alignItems: 'center',
  },
  pillHost: {
    alignSelf: 'center',
    height: FLOATING_STATUS_PILL_HEIGHT,
  },
  pillShell: {
    height: FLOATING_STATUS_PILL_HEIGHT,
    borderRadius: FLOATING_STATUS_PILL_HEIGHT / 2,
    borderWidth: 1,
    overflow: 'hidden',
  },
  pillContent: {
    height: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 4,
    paddingRight: 44,
  },
  pillText: {
    width: STATUS_MAX_TEXT_WIDTH,
    flexShrink: 0,
    fontSize: 12,
    fontWeight: '700',
  },
  textMeasure: {
    position: 'absolute',
    width: STATUS_MAX_TEXT_WIDTH,
    opacity: 0,
    fontSize: 12,
    fontWeight: '700',
  },
  statusActionContent: {
    paddingRight: 34,
  },
  statusActionPressed: {
    opacity: 0.72,
  },
  statusIcon: {
    width: 30,
    height: 30,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 15,
    borderWidth: 1,
  },
  cancelButton: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    width: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionChevron: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    width: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
