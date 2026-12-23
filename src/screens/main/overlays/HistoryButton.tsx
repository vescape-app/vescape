import { CircleIcon, ClockCounterClockwiseIcon, PauseIcon, RecordIcon } from 'phosphor-react-native'
import { Pressable, StyleSheet, View } from 'react-native'

import { IconButton } from '@/components/base/IconButton'
import {
  IconButtonExtension,
  IconButtonExtensionStat,
} from '@/components/controls/IconButtonExtension'
import { interaction, theme } from '@/constants/theme'
import { rideDistanceFromMeters } from '@/helpers/units'
import { useUserPreferences } from '@/hooks/useUserPreferences'
import { useRideRecordingAction } from '@/modules/board/hooks/useRideRecordingAction'
import { useTodayStats } from '@/modules/profile/hooks/useTodayStats'
import { DASHBOARD_CONTROL_WIDTH, DASHBOARD_EXTENSION_HEIGHT } from './dashboardControlLayout'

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
  const { recording, paused, disabled, toggle } = useRideRecordingAction(bleStatus)
  const RecordingIcon = paused ? PauseIcon : recording ? CircleIcon : RecordIcon
  const recordingLabel = paused
    ? 'Recording paused. Stop recording'
    : recording
      ? 'Recording. Stop recording'
      : 'Start recording'

  return (
    <IconButtonExtension
      edgePadding={0}
      horizontalPadding={0}
      extension={
        <View style={styles.extension}>
          <Pressable
            testID="history-recording-status"
            accessibilityRole="button"
            accessibilityLabel={recordingLabel}
            accessibilityState={{ disabled }}
            disabled={disabled}
            onPress={toggle}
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
  )
}

const styles = StyleSheet.create({
  extension: {
    width: DASHBOARD_CONTROL_WIDTH,
    height: DASHBOARD_EXTENSION_HEIGHT,
  },
  recordingStatus: {
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 6,
  },
  stats: {
    flex: 1,
    justifyContent: 'space-evenly',
    paddingHorizontal: 4,
  },
  disabled: { opacity: 0.35 },
  pressed: { opacity: interaction.pressedOpacity },
})
