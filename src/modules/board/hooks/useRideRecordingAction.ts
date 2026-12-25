import { useCallback } from 'react'
import { useShallow } from 'zustand/react/shallow'

import { pressHaptic } from '@/helpers/haptics'
import { useBleStore } from '@/modules/board/store/bleStore'

export function useRideRecordingAction(bleStatus: string) {
  const { recording, paused, failure, start, stop } = useBleStore(
    useShallow((state) => ({
      recording: state.telemetryRecordingEnabled,
      paused: state.telemetryRecordingPaused,
      failure: state.recordingFailure,
      start: state.startTelemetryRecording,
      stop: state.stopTelemetryRecording,
    })),
  )
  const disabled = !recording && (bleStatus !== 'connected' || failure != null)
  const toggle = useCallback(() => {
    if (disabled) return
    pressHaptic()
    if (recording) stop()
    else start()
  }, [disabled, recording, start, stop])

  const accessibilityLabel = !recording
    ? 'Start recording'
    : paused
      ? 'Recording paused. Stop recording'
      : 'Recording. Stop recording'

  return { recording, paused: recording && paused, disabled, accessibilityLabel, toggle }
}
