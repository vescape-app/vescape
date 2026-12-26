import { useEffect, useState } from 'react'
import { View, type LayoutChangeEvent } from 'react-native'
import type { Icon } from 'phosphor-react-native'
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated'

import { Text } from '@/components/base/Text'
import { theme, type ThemeColor } from '@/constants/theme'
import { useResolvedColor } from '@/hooks/useTheme'
import { createThemedStyles } from '@/hooks/createThemedStyles'

export interface TransferTone {
  color: ThemeColor
  text: ThemeColor
}

export type TransferLink = 'connected' | 'broken' | 'forward' | 'backward' | 'checking' | 'erasing'

interface TransferRouteProps {
  from: Icon
  to: Icon
  toSize?: number
  icon: Icon
  tone: TransferTone
  fromTone?: TransferTone
  link: TransferLink
  status: string
  detail?: string
  fromLit?: boolean
  toLit?: boolean
  testID?: string
}

const MAX_WIDTH = 300
const NODE = 60
const MIDDLE = 40
const DOT = 8
const DOTS = [0, 1 / 3, 2 / 3]
const TRIP_MS = 1500
const PING_LEG_MS = 1100
const SPIN_MS = 2200
const DASH = 6
const DASH_GAP = 5

export const ROUTE_CENTER_Y = 52

export function routeNodeOffset(availableWidth: number): number {
  return (Math.min(availableWidth, MAX_WIDTH) - NODE) / 2
}

export function TransferRoute({
  from: FromIcon,
  to: ToIcon,
  toSize,
  icon: MiddleIcon,
  tone,
  fromTone = tone,
  link,
  status,
  detail,
  fromLit = true,
  toLit = true,
  testID,
}: TransferRouteProps) {
  const styles = useStyles()
  const moving = link === 'forward' || link === 'backward'
  const label = detail ? `${status}, ${detail}` : status

  return (
    <View testID={testID} accessible accessibilityLabel={label} style={styles.row}>
      <Node icon={FromIcon} tone={fromTone} lit={fromLit} />
      <View style={styles.middle}>
        <Text
          numberOfLines={1}
          variant="detail"
          weight="700"
          style={[styles.status, { color: tone.text }]}
        >
          {status}
        </Text>
        <View style={styles.wire}>
          {moving ? (
            <MovingDots tone={tone} backward={link === 'backward'} />
          ) : link === 'checking' ? (
            <CheckingWire tone={tone} icon={MiddleIcon} />
          ) : (
            <>
              <Line tone={tone} broken={link !== 'connected'} />
              <View style={[styles.middleIcon, { borderColor: tone.color }]}>
                <MiddleIcon size={20} color={tone.color} weight="bold" />
              </View>
              {link === 'erasing' ? (
                <MovingDots tone={tone} backward />
              ) : (
                <Line tone={tone} broken={link === 'broken'} />
              )}
            </>
          )}
        </View>
        <Text numberOfLines={1} variant="hint" tone="secondary" style={styles.detail}>
          {detail ?? ' '}
        </Text>
      </View>
      <Node icon={ToIcon} size={toSize} tone={tone} lit={toLit} />
    </View>
  )
}

function CheckingWire({ tone, icon: MiddleIcon }: { tone: TransferTone; icon: Icon }) {
  const styles = useStyles()
  const [width, setWidth] = useState(0)
  const reducedMotion = useReducedMotion()
  const spin = useSharedValue(0)
  const ping = useSharedValue(0.5)

  useEffect(() => {
    if (reducedMotion) return
    spin.set(0)
    spin.set(withRepeat(withTiming(1, { duration: SPIN_MS, easing: Easing.linear }), -1))
    ping.set(0)
    ping.set(
      withRepeat(
        withTiming(1, { duration: PING_LEG_MS, easing: Easing.inOut(Easing.quad) }),
        -1,
        true,
      ),
    )
    return () => {
      cancelAnimation(spin)
      cancelAnimation(ping)
    }
  }, [spin, ping, reducedMotion])

  const spinStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${spin.value * 360}deg` }],
  }))
  const dotStyle = useAnimatedStyle(() => {
    const x = ping.value * (width - DOT)
    const fromCenter = Math.abs(x + DOT / 2 - width / 2)
    const clear = MIDDLE / 2 + DOT / 2
    return {
      opacity: width > 0 ? Math.min(1, Math.max(0, (fromCenter - clear) / DOT)) : 0,
      transform: [{ translateX: x }],
    }
  })

  return (
    <View
      style={styles.checkingWire}
      onLayout={(event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width)}
    >
      <View style={[styles.line, styles.mutedLine]} />
      <View style={[styles.middleIcon, { borderColor: tone.color }]}>
        <Animated.View style={spinStyle}>
          <MiddleIcon size={20} color={tone.color} weight="bold" />
        </Animated.View>
      </View>
      <View style={[styles.line, styles.mutedLine]} />
      <Animated.View
        style={[styles.dot, styles.pingDot, { backgroundColor: tone.color }, dotStyle]}
      />
    </View>
  )
}

function Node({
  icon: NodeIcon,
  tone,
  lit,
  size = 28,
}: {
  icon: Icon
  size?: number
  tone: TransferTone
  lit: boolean
}) {
  const styles = useStyles()
  return (
    <View style={[styles.node, { borderColor: lit ? tone.color : theme.neutral.border }]}>
      <NodeIcon size={size} color={lit ? tone.color : theme.neutral.textMuted} weight="duotone" />
    </View>
  )
}

function Line({ tone, broken }: { tone: TransferTone; broken: boolean }) {
  const styles = useStyles()
  const [width, setWidth] = useState(0)
  if (!broken) return <View style={[styles.line, { backgroundColor: tone.color }]} />
  const dashes = Math.ceil(width / (DASH + DASH_GAP))
  return (
    <View
      style={styles.dashes}
      onLayout={(event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width)}
    >
      {Array.from({ length: dashes }, (_, index) => (
        <View key={index} style={styles.dash} />
      ))}
    </View>
  )
}

function MovingDots({ tone, backward }: { tone: TransferTone; backward: boolean }) {
  const styles = useStyles()
  const [width, setWidth] = useState(0)
  const reducedMotion = useReducedMotion()
  const phase = useSharedValue(0)
  const color = useResolvedColor(tone.color)

  useEffect(() => {
    if (reducedMotion) return
    phase.set(0)
    phase.set(withRepeat(withTiming(1, { duration: TRIP_MS, easing: Easing.linear }), -1))
    return () => cancelAnimation(phase)
  }, [phase, reducedMotion])

  return (
    <View
      style={styles.track}
      onLayout={(event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width)}
    >
      <View style={styles.trackLine} />
      {width > 0
        ? DOTS.map((offset) => (
            <Dot
              key={offset}
              phase={phase}
              offset={offset}
              width={width}
              backward={backward}
              color={color}
            />
          ))
        : null}
    </View>
  )
}

function Dot({
  phase,
  offset,
  width,
  backward,
  color,
}: {
  phase: SharedValue<number>
  offset: number
  width: number
  backward: boolean
  color: string
}) {
  const styles = useStyles()
  const style = useAnimatedStyle(() => {
    const t = (phase.value + offset) % 1
    const along = backward ? 1 - t : t
    const fade = Math.min(1, Math.min(t, 1 - t) / 0.12)
    return { opacity: fade, transform: [{ translateX: along * (width - DOT) }] }
  })
  return <Animated.View style={[styles.dot, { backgroundColor: color }, style]} />
}

const useStyles = createThemedStyles((t) => ({
  row: {
    width: '100%',
    maxWidth: MAX_WIDTH,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 4,
  },
  node: {
    width: NODE,
    height: NODE,
    borderRadius: NODE / 2,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  middle: {
    flex: 1,
    minWidth: 0,
    alignItems: 'stretch',
    gap: 6,
  },
  status: { lineHeight: 22, textAlign: 'center' },
  wire: {
    height: MIDDLE,
    flexDirection: 'row',
    alignItems: 'center',
  },
  line: {
    flex: 1,
    height: 2,
    borderRadius: 1,
  },
  dashes: {
    flex: 1,
    height: 2,
    flexDirection: 'row',
    gap: DASH_GAP,
    overflow: 'hidden',
  },
  dash: {
    width: DASH,
    height: 2,
    borderRadius: 1,
    backgroundColor: t.neutral.border,
  },
  mutedLine: {
    backgroundColor: t.neutral.border,
  },
  checkingWire: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  pingDot: {
    top: (MIDDLE - DOT) / 2,
  },
  middleIcon: {
    width: MIDDLE,
    height: MIDDLE,
    borderRadius: MIDDLE / 2,
    borderWidth: 1.5,
    marginHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  track: {
    flex: 1,
    height: DOT,
    justifyContent: 'center',
  },
  trackLine: {
    height: 2,
    borderRadius: 1,
    backgroundColor: t.neutral.border,
  },
  dot: {
    position: 'absolute',
    left: 0,
    width: DOT,
    height: DOT,
    borderRadius: DOT / 2,
  },
  detail: { lineHeight: 22, textAlign: 'center', fontVariant: ['tabular-nums'] },
}))
