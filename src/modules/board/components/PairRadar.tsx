import { useEffect } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { CheckIcon, DeviceMobileIcon, type Icon } from 'phosphor-react-native'
import Animated, {
  cancelAnimation,
  Easing,
  FadeIn,
  FadeOut,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated'
import Svg, { Circle } from 'react-native-svg'

import { SIGNAL_LOOK } from '@/components/base/SignalStrength'
import { Text } from '@/components/base/Text'
import { OnewheelIcon } from '@/components/icons/OnewheelIcon'
import { theme, type ThemeColor } from '@/constants/theme'
import { useResolvedColor, useResolvedNeutralColors } from '@/hooks/useTheme'
import {
  RADAR_BANDS,
  RADAR_RING_RADII,
  radarLabelAbove,
  radarOffset,
  type RadarBlip,
} from '@/modules/board/lib/pairRadar'

export const RADAR_HEIGHT = 390

const NODE = 60
const BLIP_WIDTH = 112
const LABEL_HEIGHT = 36
const PULSE_MS = 3000
const MOVE_MS = 600
const RING_WIDTH = 1
const RING_DASH = [4.5, 4.5]
const OUTER_RADIUS = RADAR_RING_RADII[2]
const LABEL_SIZE = { strong: 13, good: 12, weak: 11 } as const

const OTHER_DOTS = [
  [18, 30],
  [30, 14],
  [71, 12],
  [88, 34],
  [93, 62],
  [64, 84],
  [36, 82],
  [12, 70],
  [41, 26],
  [72, 68],
  [25, 50],
  [60, 24],
] as const

export interface RadarBoard {
  blip: RadarBlip
  name: string
  note?: string
  added: boolean
}

export interface RadarGlide {
  progress: SharedValue<number>
  targetX: number
  targetY: SharedValue<number>
}

interface PairRadarProps {
  width: number
  boards: RadarBoard[]
  otherCount: number
  blocked?: { icon: Icon; color: ThemeColor }
  pickedId: string | null
  glide: RadarGlide
  onPress: (id: string) => void
}

export function PairRadar({
  width,
  boards,
  otherCount,
  blocked,
  pickedId,
  glide,
  onPress,
}: PairRadarProps) {
  const neutral = useResolvedNeutralColors()
  const ringColor = useResolvedColor(blocked?.color ?? theme.neutral.textSecondary)
  const { progress, targetX, targetY } = glide
  const fadeStyle = useAnimatedStyle(() => ({ opacity: 1 - progress.value }))
  const phoneStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: -targetX * progress.value },
      { translateY: targetY.value * progress.value },
    ],
  }))
  const CenterIcon = blocked?.icon ?? DeviceMobileIcon
  const centerColor = blocked?.color ?? theme.palette.sky.color

  return (
    <View style={[styles.radar, { width }]} testID="pair-radar">
      <Animated.View pointerEvents="none" style={[styles.layer, fadeStyle]}>
        <Svg width={OUTER_RADIUS * 2 + 2} height={OUTER_RADIUS * 2 + 2}>
          {RADAR_RING_RADII.map((radius) => (
            <Circle
              key={radius}
              cx={OUTER_RADIUS + 1}
              cy={OUTER_RADIUS + 1}
              r={radius}
              fill="none"
              stroke={theme.alpha(ringColor, 0.3)}
              strokeWidth={RING_WIDTH}
              strokeDasharray={RING_DASH}
            />
          ))}
        </Svg>
      </Animated.View>
      {blocked ? null : (
        <Animated.View pointerEvents="none" style={[styles.layer, fadeStyle]}>
          <Pulse delayMs={0} />
          <Pulse delayMs={PULSE_MS / 2} />
        </Animated.View>
      )}
      {boards.length === 0 && !blocked
        ? OTHER_DOTS.slice(0, otherCount).map(([left, top]) => (
            <Animated.View
              key={`${left}-${top}`}
              entering={FadeIn}
              exiting={FadeOut}
              pointerEvents="none"
              style={[
                styles.otherDot,
                { left: `${left}%`, top: `${top}%`, backgroundColor: neutral.textDim },
              ]}
            />
          ))
        : null}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.node,
          styles.phone,
          { left: width / 2 - NODE / 2, borderColor: centerColor, backgroundColor: neutral.bg },
          phoneStyle,
        ]}
      >
        <CenterIcon size={28} color={centerColor} weight="duotone" />
      </Animated.View>
      {boards.map((board) => (
        <Blip
          key={board.blip.id}
          board={board}
          radarWidth={width}
          picked={board.blip.id === pickedId}
          disabled={pickedId !== null}
          glide={glide}
          onPress={onPress}
        />
      ))}
    </View>
  )
}

function Pulse({ delayMs }: { delayMs: number }) {
  const reducedMotion = useReducedMotion()
  const phase = useSharedValue(0)

  useEffect(() => {
    if (reducedMotion) return
    phase.set(
      withDelay(
        delayMs,
        withRepeat(withTiming(1, { duration: PULSE_MS, easing: Easing.out(Easing.quad) }), -1),
      ),
    )
    return () => cancelAnimation(phase)
  }, [delayMs, phase, reducedMotion])

  const style = useAnimatedStyle(() => ({
    opacity: phase.value === 0 ? 0 : 0.8 * (1 - phase.value),
    transform: [{ scale: 0.18 + 0.82 * phase.value }],
  }))
  return <Animated.View style={[styles.pulse, style]} />
}

function Blip({
  board,
  radarWidth,
  picked,
  disabled,
  glide,
  onPress,
}: {
  board: RadarBoard
  radarWidth: number
  picked: boolean
  disabled: boolean
  glide: RadarGlide
  onPress: (id: string) => void
}) {
  const { blip, name, note, added } = board
  const neutral = useResolvedNeutralColors()
  const look = SIGNAL_LOOK[blip.band]
  const color = picked || added ? theme.palette.sky.color : look.color
  const offset = radarOffset(blip, radarWidth)
  const labelAbove = radarLabelAbove(blip)
  const size = RADAR_BANDS[blip.band].size / NODE
  const x = useSharedValue(offset.x)
  const y = useSharedValue(offset.y)
  const scale = useSharedValue(size)
  const { progress, targetX, targetY } = glide

  useEffect(() => {
    x.set(withTiming(offset.x, { duration: MOVE_MS }))
    y.set(withTiming(offset.y, { duration: MOVE_MS }))
    scale.set(withTiming(size, { duration: MOVE_MS }))
  }, [offset.x, offset.y, scale, size, x, y])

  const placeStyle = useAnimatedStyle(() => {
    const t = picked ? progress.value : 0
    return {
      opacity: picked ? 1 : 1 - progress.value,
      transform: [
        { translateX: x.value + (targetX - x.value) * t },
        { translateY: y.value + (targetY.value - y.value) * t },
      ],
    }
  })
  const circleStyle = useAnimatedStyle(() => {
    const t = picked ? progress.value : 0
    return { transform: [{ scale: scale.value + (1 - scale.value) * t }] }
  })
  const labelStyle = useAnimatedStyle(() => {
    const gap = (NODE * (1 - scale.value)) / 2
    return {
      opacity: 1 - progress.value,
      transform: [{ translateY: labelAbove ? gap - 4 : 4 - gap }],
    }
  })

  return (
    <Animated.View
      style={[
        styles.blip,
        {
          left: (radarWidth - BLIP_WIDTH) / 2,
          top: (RADAR_HEIGHT - NODE) / 2 - (labelAbove ? LABEL_HEIGHT : 0),
        },
        placeStyle,
      ]}
    >
      <Animated.View entering={FadeIn}>
        <Pressable
          onPress={() => onPress(blip.id)}
          disabled={disabled}
          testID={`pair-board-${blip.id}`}
          accessibilityRole="button"
          accessibilityLabel={[name, note, look.label].filter(Boolean).join(', ')}
          style={[styles.blipPress, labelAbove && styles.blipLabelAbove]}
        >
          <Animated.View
            style={[styles.node, { borderColor: color, backgroundColor: neutral.bg }, circleStyle]}
          >
            <OnewheelIcon size={40} color={color} weight="duotone" />
            {added && !picked ? (
              <View
                style={[
                  styles.badge,
                  { backgroundColor: neutral.bg, borderColor: theme.palette.sky.color },
                ]}
              >
                <CheckIcon size={12} color={theme.palette.sky.color} weight="bold" />
              </View>
            ) : null}
          </Animated.View>
          <Animated.View style={[styles.label, labelAbove && styles.labelAbove, labelStyle]}>
            <Text
              numberOfLines={1}
              style={[
                styles.name,
                {
                  color: added ? theme.palette.sky.text : neutral.textPrimary,
                  fontSize: LABEL_SIZE[blip.band],
                  backgroundColor: neutral.bg,
                },
              ]}
            >
              {name}
            </Text>
            {note ? (
              <Text
                numberOfLines={1}
                style={[
                  styles.note,
                  {
                    color: added ? theme.palette.sky.text : neutral.textSecondary,
                    backgroundColor: neutral.bg,
                  },
                ]}
              >
                {note}
              </Text>
            ) : null}
          </Animated.View>
        </Pressable>
      </Animated.View>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  radar: {
    height: RADAR_HEIGHT,
  },
  layer: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pulse: {
    position: 'absolute',
    width: OUTER_RADIUS * 2,
    height: OUTER_RADIUS * 2,
    borderRadius: OUTER_RADIUS,
    borderWidth: 2,
    borderColor: theme.palette.sky.color,
  },
  otherDot: {
    position: 'absolute',
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  node: {
    width: NODE,
    height: NODE,
    borderRadius: NODE / 2,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  phone: {
    position: 'absolute',
    top: (RADAR_HEIGHT - NODE) / 2,
  },
  blip: {
    position: 'absolute',
    width: BLIP_WIDTH,
  },
  blipPress: {
    height: NODE + LABEL_HEIGHT,
    alignItems: 'center',
  },
  blipLabelAbove: {
    flexDirection: 'column-reverse',
  },
  badge: {
    position: 'absolute',
    top: -5,
    right: -5,
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    height: LABEL_HEIGHT,
    maxWidth: '100%',
    alignItems: 'center',
  },
  labelAbove: {
    justifyContent: 'flex-end',
  },
  name: {
    fontWeight: '700',
    lineHeight: 17,
    paddingHorizontal: 4,
    borderRadius: 6,
  },
  note: {
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 15,
    paddingHorizontal: 4,
    borderRadius: 6,
  },
})
