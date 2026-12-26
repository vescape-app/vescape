import { getVescFaultCapture, type VescFaultCaptureDetail } from 'vescape-core'

import { useAsyncRead } from '@/hooks/useAsyncRead'

export function useVescFaultCapture(occurrenceId: string, enabled: boolean) {
  const { value, loading, error } = useAsyncRead<VescFaultCaptureDetail | null>(
    async () => (enabled ? getVescFaultCapture(occurrenceId) : null),
    null,
    `${enabled}:${occurrenceId}`,
  )
  return {
    capture: value,
    loading,
    error: error ? 'Telemetry capture could not be loaded.' : null,
  }
}
