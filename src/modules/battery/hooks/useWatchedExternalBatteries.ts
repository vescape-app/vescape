import { useCallback } from 'react'
import { useFocusEffect } from 'expo-router'

import { watchExternalBatteries } from '@/modules/battery/store/externalBatteryStore'

export function useWatchedExternalBatteries(batteryIds: readonly string[]): void {
  const key = batteryIds.join('\n')
  useFocusEffect(
    useCallback(() => (key ? watchExternalBatteries(key.split('\n')) : undefined), [key]),
  )
}
