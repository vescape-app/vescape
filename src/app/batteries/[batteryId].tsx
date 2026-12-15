import { router, useLocalSearchParams } from 'expo-router'

import { routes } from '@/navigation/routes'
import { ExternalBatteryScreen } from '@/screens/externalBatteries/ExternalBatteryScreen'

export default function ExternalBatteryRoute() {
  const { batteryId } = useLocalSearchParams<{ batteryId: string }>()
  return (
    <ExternalBatteryScreen
      batteryId={batteryId}
      onFind={() => router.push(routes.externalBatteryScan)}
      onDeleted={() => {
        if (router.canGoBack()) router.back()
      }}
    />
  )
}
