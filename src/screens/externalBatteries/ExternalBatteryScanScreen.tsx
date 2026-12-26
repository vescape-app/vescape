import { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, StyleSheet, View } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { BatteryHighIcon } from 'phosphor-react-native'
import {
  startExternalBatteryCandidate,
  stopExternalBatteryCandidate,
  type ExternalBatteryDeviceEvent,
} from 'vescape-core'

import { DeviceRow } from '@/components/base/DeviceRow'
import { Page } from '@/components/base/Page'
import { Text } from '@/components/base/Text'
import { IconHero } from '@/components/settings/IconHero'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { theme } from '@/constants/theme'
import {
  startExternalBatteryScan,
  useExternalBatteryStore,
} from '@/modules/battery/store/externalBatteryStore'
import { usePermissions } from '@/modules/settings/hooks/usePermissions'
import { ExternalBatterySetup } from '@/screens/externalBatteries/ExternalBatterySetup'
import { BATTERY_ICONS } from '@/screens/externalBatteries/batteryIcons'

export function ExternalBatteryScanScreen({
  boardId,
  onSaved,
}: {
  boardId: string | null
  onSaved: (batteryId: string) => void
}) {
  const { status, request } = usePermissions()
  const devices = useExternalBatteryStore((s) => s.devices)
  const scanError = useExternalBatteryStore((s) => s.scanError)
  const [picked, setPicked] = useState<ExternalBatteryDeviceEvent | null>(null)
  const scanning = status === 'granted' && picked === null

  useEffect(() => {
    void request()
  }, [request])

  useFocusEffect(useCallback(() => (scanning ? startExternalBatteryScan() : undefined), [scanning]))

  useEffect(() => {
    if (!picked) return
    startExternalBatteryCandidate(picked.id, picked.type)
    return stopExternalBatteryCandidate
  }, [picked])

  const problem =
    status === 'denied'
      ? 'Bluetooth permission required'
      : scanError === 'bluetooth-unavailable'
        ? 'Bluetooth is off or unavailable'
        : scanError === 'scan-failed'
          ? 'The scan could not start'
          : null

  return (
    <Page padding="lg" keyboardShouldPersistTaps="handled">
      {picked ? (
        <ExternalBatterySetup
          key={picked.id}
          device={picked}
          initialBoardId={boardId}
          onSaved={onSaved}
          onCancel={() => setPicked(null)}
        />
      ) : (
        <>
          <IconHero
            icons={BATTERY_ICONS}
            description="Keep the battery close and awake. If another app is connected to it, close that app first."
          />
          <View style={styles.status}>
            {scanning && !problem ? (
              <ActivityIndicator color={theme.palette.sky.color} size="small" />
            ) : null}
            <Text variant="body" tone="secondary">
              {problem ?? 'Looking for supported batteries…'}
            </Text>
          </View>
          {devices.length > 0 ? (
            <SettingsCard>
              {devices.map((device) => (
                <DeviceRow
                  key={device.id}
                  id={device.id}
                  icon={BatteryHighIcon}
                  accent={theme.palette.green.color}
                  name={device.name ?? device.typeLabel}
                  rssi={device.rssi}
                  onPress={() => setPicked(device)}
                />
              ))}
            </SettingsCard>
          ) : null}
        </>
      )}
    </Page>
  )
}

const styles = StyleSheet.create({
  status: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
})
