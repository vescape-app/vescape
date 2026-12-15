import { router, useLocalSearchParams } from 'expo-router'

import { routes } from '@/navigation/routes'
import { ExternalBatteryScanScreen } from '@/screens/externalBatteries/ExternalBatteryScanScreen'

export default function ExternalBatteryScanRoute() {
  const { boardId } = useLocalSearchParams<{ boardId?: string }>()
  return (
    <ExternalBatteryScanScreen
      boardId={boardId ?? null}
      onSaved={(batteryId) =>
        router.dismissTo({ pathname: routes.externalBattery, params: { batteryId } })
      }
    />
  )
}
