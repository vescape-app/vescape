import { CircleIcon, ClockCounterClockwiseIcon, PauseIcon, RecordIcon } from 'phosphor-react-native'
import { useEffect, useRef } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'

import { IconButton } from '@/components/base/IconButton'
import {
  IconButtonExtension,
  IconButtonExtensionStat,
} from '@/components/controls/IconButtonExtension'
import { HintBubble } from '@/components/overlays/HintBubble'
import { useTimedHint } from '@/components/overlays/useTimedHint'
import { interaction, theme } from '@/constants/theme'
import { rideDistanceFromMeters } from '@/helpers/units'
import { useUserPreferences } from '@/hooks/useUserPreferences'
import { useRideRecordingAction } from '@/modules/board/hooks/useRideRecordingAction'
import { useTodayStats } from '@/modules/profile/hooks/useTodayStats'
import {
  DASHBOARD_CONTROL_WIDTH,
  DASHBOARD_EXTENSION_HEIGHT,
  DASHBOARD_HINT_OFFSET,
} from './dashboardControlLayout'

const RECORDING_HEIGHT = 44
const RECORDING_PADDING_TOP = 4
const RECORDING_CENTER_Y = (RECORDING_HEIGHT + RECORDING_PADDING_TOP) / 2
const RECORDING_HINTS = {
  started: {
    text: 'Recording started',
    accent: theme.status.error,
    centerY: RECORDING_CENTER_Y,
  },
  stopped: {
    text: 'Recording stopped',
    accent: { color: theme.neutral.textSecondary, text: theme.neutral.textPrimary },
    centerY: RECORDING_CENTER_Y,
  },
} as const

interface HistoryButtonProps {
  bleStatus: string
  onPress: () => void
}

export function HistoryButton({ bleStatus, onPress }: HistoryButtonProps) {
  const today = useTodayStats()
  const { distanceUnit } = useUserPreferences()
  const distance = rideDistanceFromMeters(today.distanceM ?? 0, distanceUnit).toFixed(1)
  const minutes = today.rideTimeMs / 60_000
  const [time, timeUnit] =
    minutes < 60 ? [String(Math.round(minutes)), 'min'] : [(minutes / 60).toFixed(1), 'h']
  const { recording, paused, disabled, accessibilityLabel, toggle } =
    useRideRecordingAction(bleStatus)
  const { hint, showHint } = useTimedHint()
  const requestedRef = useRef<boolean | null>(null)
  useEffect(() => {
    if (requestedRef.current === recording)
      showHint(recording ? RECORDING_HINTS.started : RECORDING_HINTS.stopped)
    requestedRef.current = null
  }, [recording, showHint])
  const handleRecordingPress = () => {
    requestedRef.current = !recording
    toggle()
  }
  const RecordingIcon = paused ? PauseIcon : recording ? CircleIcon : RecordIcon

  return (
    <View collapsable={false}>
      <IconButtonExtension
        edgePadding={0}
        horizontalPadding={0}
        extension={
          <View style={styles.extension}>
            <Pressable
              testID="history-recording-status"
              accessibilityRole="button"
              accessibilityLabel={accessibilityLabel}
              accessibilityState={{ disabled }}
              disabled={disabled}
              onPress={handleRecordingPress}
              style={({ pressed }) => [
                styles.recordingStatus,
                disabled && styles.disabled,
                pressed && styles.pressed,
              ]}
            >
              <RecordingIcon
                size={paused ? 14 : 12}
                color={paused ? theme.neutral.textSecondary : theme.status.error.color}
                weight={recording ? 'fill' : 'regular'}
              />
            </Pressable>
            <Pressable
              testID="history-today-stats"
              accessibilityRole="button"
              accessibilityLabel={`Today ${distance} ${distanceUnit}, ${time} ${timeUnit}`}
              onPress={onPress}
              style={({ pressed }) => [styles.stats, pressed && styles.pressed]}
            >
              <IconButtonExtensionStat value={distance} unit={distanceUnit} />
              <IconButtonExtensionStat value={time} unit={timeUnit} />
            </Pressable>
          </View>
        }
      >
        <IconButton
          icon={ClockCounterClockwiseIcon}
          size="lg"
          onPress={onPress}
          testID="history-button"
        />
      </IconButtonExtension>
      <HintBubble
        testID="history-recording-hint"
        hint={hint}
        side="right"
        offset={DASHBOARD_HINT_OFFSET}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  extension: {
    width: DASHBOARD_CONTROL_WIDTH,
    height: DASHBOARD_EXTENSION_HEIGHT,
  },
  recordingStatus: {
    height: RECORDING_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: RECORDING_PADDING_TOP,
  },
  stats: {
    flex: 1,
    justifyContent: 'space-evenly',
    paddingHorizontal: 4,
  },
  disabled: { opacity: 0.35 },
  pressed: { opacity: interaction.pressedOpacity },
})
