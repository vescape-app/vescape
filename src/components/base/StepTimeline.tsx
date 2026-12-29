import { useEffect, useRef, type ReactNode } from 'react'
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'
import { XIcon, type Icon } from 'phosphor-react-native'
import Animated, {
  Easing,
  FadeIn,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from 'react-native-reanimated'

import { ProgressRing } from '@/components/base/ProgressRing'
import { Text } from '@/components/base/Text'
import { theme, type ThemeColor } from '@/constants/theme'
import { useResolvedColor } from '@/hooks/useTheme'

export type StepState = 'done' | 'active' | 'pending' | 'failed'

export interface StepProgress {
  done: number
  parts: number
}

export interface TimelineStep {
  key: string
  icon: Icon
  label: string
  caption?: string
  content?: ReactNode
  state: StepState
  progress?: StepProgress
}

interface Props {
  steps: TimelineStep[]
  style?: StyleProp<ViewStyle>
  testID?: string
}

const GLYPH = 46
const PART_MS = 180
const CLOSE_MS = 160
const CREEP_MS = 1600
const CREEP_SHARE = 0.7
const CONNECTOR_MS = 220

const GLYPH_COLOR: Record<StepState, ThemeColor> = {
  done: theme.palette.green.color,
  active: theme.palette.sky.color,
  failed: theme.status.error.color,
  pending: theme.neutral.border,
}

export function StepTimeline({ steps, style, testID }: Props) {
  return (
    <View style={[styles.timeline, style]} testID={testID}>
      {steps.map((step, i) => (
        <StepRow key={step.key} step={step} isLast={i === steps.length - 1} />
      ))}
    </View>
  )
}

function StepRow({ step, isLast }: { step: TimelineStep; isLast: boolean }) {
  const { state, progress } = step
  return (
    <View style={[styles.row, isLast ? null : styles.rowTall]}>
      <View style={styles.glyphCol}>
        <StepGlyph
          icon={step.icon}
          state={state}
          done={progress?.done ?? 0}
          parts={progress?.parts ?? 1}
        />
        {isLast ? null : <Connector filled={state === 'done'} />}
      </View>
      <View style={styles.rowText}>
        <Text
          style={[styles.rowLabel, state === 'pending' && styles.rowLabelDim]}
          numberOfLines={1}
        >
          {step.label}
        </Text>
        {step.caption ? (
          <Animated.View key={step.caption} entering={FadeIn.duration(PART_MS)}>
            <Text
              style={[styles.rowCaption, state === 'failed' && styles.rowCaptionError]}
              numberOfLines={2}
            >
              {step.caption}
            </Text>
          </Animated.View>
        ) : null}
        {step.content ? <View style={styles.rowContent}>{step.content}</View> : null}
      </View>
    </View>
  )
}

function Connector({ filled }: { filled: boolean }) {
  const mounted = useRef(false)
  const fill = useSharedValue(filled ? 1 : 0)

  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true
      return
    }
    fill.set(filled ? withDelay(CLOSE_MS, withTiming(1, { duration: CONNECTOR_MS })) : 0)
  }, [fill, filled])

  const fillStyle = useAnimatedStyle(() => ({ transform: [{ scaleY: fill.value }] }))

  return (
    <View style={styles.connector}>
      <Animated.View style={[styles.connectorFill, fillStyle]} />
    </View>
  )
}

function StepGlyph({
  icon: StepIcon,
  state,
  done,
  parts,
}: {
  icon: Icon
  state: StepState
  done: number
  parts: number
}) {
  const color = GLYPH_COLOR[state]
  const borderColor = useResolvedColor(state === 'active' ? theme.neutral.border : color)
  const previousState = useRef(state)
  const end = useSharedValue(state === 'done' ? 1 : 0)
  const ringOpacity = useSharedValue(state === 'active' ? 1 : 0)
  const settling = useSharedValue(0)

  useEffect(() => {
    const previous = previousState.current
    previousState.current = state
    if (state === 'active') {
      if (previous !== 'active') end.set(0)
      settling.set(0)
      ringOpacity.set(withTiming(1, { duration: PART_MS }))
      end.set(
        withSequence(
          withTiming(done / parts, { duration: PART_MS, easing: Easing.out(Easing.quad) }),
          withTiming((done + CREEP_SHARE) / parts, {
            duration: CREEP_MS,
            easing: Easing.bezier(0.2, 0.7, 0.3, 1),
          }),
        ),
      )
      return
    }
    if (state === 'done' && previous === 'active') {
      settling.set(CLOSE_MS)
      end.set(withTiming(1, { duration: CLOSE_MS, easing: Easing.out(Easing.quad) }))
      ringOpacity.set(withDelay(CLOSE_MS, withTiming(0, { duration: PART_MS })))
      return
    }
    settling.set(0)
    ringOpacity.set(0)
  }, [done, end, parts, ringOpacity, settling, state])

  const ringStyle = useAnimatedStyle(() => ({ opacity: ringOpacity.value }))
  const outlineStyle = useAnimatedStyle(() => ({
    borderColor: withDelay(settling.value, withTiming(borderColor, { duration: PART_MS })),
  }))
  const GlyphIcon = state === 'failed' ? XIcon : StepIcon

  return (
    <View style={styles.glyph}>
      <Animated.View style={[styles.outline, outlineStyle]} />
      <Animated.View style={[styles.ring, ringStyle]}>
        <ProgressRing size={GLYPH} color={theme.palette.sky.color} progress={end} />
      </Animated.View>
      <GlyphIcon
        size={22}
        color={state === 'pending' ? theme.neutral.textMuted : color}
        weight={state === 'failed' ? 'bold' : 'duotone'}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  timeline: {
    alignSelf: 'center',
    width: 240,
    maxWidth: '100%',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 16,
  },
  rowTall: {
    minHeight: 76,
  },
  glyphCol: {
    width: GLYPH,
    alignItems: 'center',
  },
  connector: {
    width: 2,
    flex: 1,
    minHeight: 20,
    marginVertical: 4,
    borderRadius: 1,
    overflow: 'hidden',
    backgroundColor: theme.neutral.border,
  },
  connectorFill: {
    flex: 1,
    transformOrigin: 'top',
    backgroundColor: theme.palette.green.color,
  },
  glyph: {
    width: GLYPH,
    height: GLYPH,
    alignItems: 'center',
    justifyContent: 'center',
  },
  outline: {
    ...StyleSheet.absoluteFill,
    borderRadius: GLYPH / 2,
    borderWidth: 1.5,
  },
  ring: {
    ...StyleSheet.absoluteFill,
  },
  rowText: {
    flex: 1,
    paddingTop: 4,
    gap: 1,
  },
  rowLabel: {
    color: theme.neutral.textPrimary,
    fontSize: 15,
    fontWeight: '700',
  },
  rowLabelDim: {
    color: theme.neutral.textMuted,
  },
  rowCaption: {
    color: theme.neutral.textSecondary,
    fontSize: 13,
    fontWeight: '500',
    lineHeight: 17,
    fontVariant: ['tabular-nums'],
  },
  rowCaptionError: {
    color: theme.status.error.text,
  },
  rowContent: {
    marginTop: 8,
    marginBottom: 12,
  },
})
