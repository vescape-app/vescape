import { useCallback } from 'react'
import { useShallow } from 'zustand/react/shallow'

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
    if (recording) stop()
    else start()
  }, [disabled, recording, start, stop])

  return { recording, paused: recording && paused, disabled, toggle }
}
