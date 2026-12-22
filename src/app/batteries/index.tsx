import { router } from 'expo-router'

import { routes } from '@/navigation/routes'
import { ExternalBatteriesScreen } from '@/screens/externalBatteries/ExternalBatteriesScreen'

export default function ExternalBatteriesRoute() {
  return (
    <ExternalBatteriesScreen
      onAdd={() => router.push(routes.externalBatteryScan)}
      onOpen={(batteryId) =>
        router.push({ pathname: routes.externalBattery, params: { batteryId } })
      }
    />
  )
}
