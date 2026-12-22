import { StyleSheet, View } from 'react-native'
import { Canvas } from '@shopify/react-native-skia'
import { useDerivedValue, useSharedValue, type DerivedValue } from 'react-native-reanimated'

import { Button } from '@/components/base/Button'
import { MonoText } from '@/components/base/MonoValue'
import { CountdownRing } from '@/components/base/ProgressRing'
import { Text } from '@/components/base/Text'
import type { TiltMode } from '@/modules/board/store/tiltModeStore'
import { theme } from '@/constants/theme'
import { RESET_WINDOW_MS } from '@/modules/board/hooks/useDoubleTapReset'

export const TILT_PAD_HEIGHT = 240
const READOUT_HEIGHT = 30
const READOUT_GAP = 8
const RESET_RING_SIZE = 18
export const TILT_STAGE_HEIGHT = TILT_PAD_HEIGHT + READOUT_HEIGHT + READOUT_GAP

export function TiltPanelReadout({
  value,
  detail,
}: {
  value: DerivedValue<string>
  detail: DerivedValue<string>
}) {
  const size = useSharedValue({ width: 0, height: 0 })
  const width = useDerivedValue(() => size.value.width)
  return (
    <Canvas style={styles.readout} onSize={size} pointerEvents="none">
      <MonoText
        text={value}
        size={22}
        color={theme.palette.sky.text}
        align="center"
        width={width}
        height={READOUT_HEIGHT}
      />
      <MonoText
        text={detail}
        size={12}
        color={theme.neutral.textSecondary}
        align="right"
        width={width}
        height={READOUT_HEIGHT}
      />
    </Canvas>
  )
}

const MODE_DESCRIPTIONS: Record<TiltMode, string> = {
  joystick:
    'Hold the stick to slowly change the board angle.\nFurther is faster. Let go to keep it.',
  distance: 'Left or right: tilt. Up or down: distance.\nTilt fades to zero as you ride it.',
  time: 'Left or right: tilt. Up or down: time.\nTilt fades to zero as time runs out.',
}

export function TiltPanelFooter({
  mode,
  readOnlyLabel,
  resetArmed,
  canCancel,
  onCancel,
}: {
  mode: TiltMode
  readOnlyLabel: string | null
  resetArmed: boolean
  canCancel: boolean
  onCancel: () => void
}) {
  if (readOnlyLabel != null) return <Text style={styles.note}>{readOnlyLabel}</Text>
  return (
    <View>
      <Text style={styles.note}>{MODE_DESCRIPTIONS[mode]}</Text>
      <View style={styles.resetRing}>
        {resetArmed && (
          <CountdownRing
            size={RESET_RING_SIZE}
            strokeWidth={2}
            color={theme.palette.amber.color}
            durationMs={RESET_WINDOW_MS}
          />
        )}
      </View>
      <Text style={[styles.note, resetArmed && styles.noteArmed]}>Double-tap to reset</Text>
      <Button
        label="Cancel tilt"
        onPress={onCancel}
        disabled={!canCancel}
        variant="destructive"
        size="lg"
        style={styles.cancel}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  readout: {
    height: READOUT_HEIGHT,
    marginBottom: READOUT_GAP,
  },
  resetRing: {
    height: RESET_RING_SIZE,
    marginTop: 8,
    alignItems: 'center',
  },
  note: {
    marginTop: 8,
    textAlign: 'center',
    color: theme.neutral.textSecondary,
    fontSize: 12,
  },
  noteArmed: {
    color: theme.palette.amber.text,
  },
  cancel: {
    alignSelf: 'stretch',
    marginTop: 8,
  },
})
