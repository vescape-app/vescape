import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, StyleSheet, View } from 'react-native'
import { InlineError } from '@/components/base/InlineError'
import { useShallow } from 'zustand/react/shallow'

import { Page } from '@/components/base/Page'
import { Text } from '@/components/base/Text'
import { DeviceRow } from '@/components/base/DeviceRow'
import { IconHero } from '@/components/settings/IconHero'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { AccessoryCompatibilityNotice } from '@/modules/accessories/components/AccessoryCompatibilityNotice'
import { AccessoryCapabilityRow } from '@/modules/accessories/components/AccessoryCapabilityRow'
import { inspectionErrorCopy } from '@/modules/accessories/lib/accessoryStatus'
import { useAccessoryDiscoveryStore } from '@/modules/accessories/store/accessoryDiscoveryStore'
import { useAccessoryStore } from '@/modules/accessories/store/accessoryStore'
import { Button } from '@/components/base/Button'
import { usePermissions } from '@/modules/settings/hooks/usePermissions'
import { theme } from '@/constants/theme'
import type { AccessoryInspection } from 'vescape-core'
import { ACCESSORY_ICONS, AccessoryIcon } from '@/modules/accessories/constants/accessoryIcon'

export function AccessoryScanScreen({
  onOpenAccessory,
}: {
  onOpenAccessory: (accessoryId: string) => void
}) {
  const { status, request } = usePermissions()
  const {
    devices,
    scanning,
    scanError,
    inspecting,
    startScan,
    stopScan,
    inspect,
    cancelInspection,
  } = useAccessoryDiscoveryStore(
    useShallow((s) => ({
      devices: s.devices,
      scanning: s.scanning,
      scanError: s.scanError,
      inspecting: s.inspecting,
      startScan: s.startScan,
      stopScan: s.stopScan,
      inspect: s.inspect,
      cancelInspection: s.cancelInspection,
    })),
  )
  const enroll = useAccessoryStore((s) => s.enroll)
  const enrolling = useAccessoryStore((s) => s.enrolling)
  const [result, setResult] = useState<AccessoryInspection | null>(null)
  const [enrollError, setEnrollError] = useState<string | null>(null)
  const live = useRef(true)

  useEffect(() => {
    void request()
  }, [request])

  useEffect(() => {
    live.current = true
    if (status === 'granted') startScan()
    return () => {
      live.current = false
      stopScan()
      cancelInspection()
    }
  }, [status, startScan, stopScan, cancelInspection])

  const onSelect = useCallback(
    async (deviceId: string) => {
      setResult(null)
      setEnrollError(null)
      const inspection = await inspect(deviceId)
      if (!live.current) return
      setResult(inspection)
    },
    [inspect],
  )

  const onAdd = useCallback(
    async (deviceId: string) => {
      setEnrollError(null)
      const enrollment = await enroll(deviceId)
      if (!live.current) return
      if (enrollment.accessoryId) {
        onOpenAccessory(enrollment.accessoryId)
        return
      }
      setEnrollError(enrollment.error ?? 'connect-failed')
    },
    [enroll, onOpenAccessory],
  )

  const subtitle =
    status === 'denied'
      ? 'Bluetooth permission required'
      : scanError === 'bluetooth-unavailable'
        ? 'Bluetooth is off or unavailable'
        : scanError === 'scan-failed'
          ? 'The scan could not start'
          : enrolling
            ? 'Adding the accessory…'
            : inspecting
              ? 'Reading the accessory…'
              : scanning
                ? 'Scanning for accessories…'
                : 'Scan stopped'

  return (
    <Page padding="lg" contentContainerStyle={styles.list}>
      <View style={styles.header}>
        <IconHero
          icons={ACCESSORY_ICONS}
          description="Accessories are found by the service they advertise, not by their name."
        />
        <View style={styles.statusLine}>
          {(scanning || inspecting || enrolling) && (
            <ActivityIndicator color={theme.palette.sky.color} size="small" />
          )}
          <Text variant="body" tone="secondary">
            {subtitle}
          </Text>
        </View>
        {result && !result.manifest && result.error ? (
          <InlineError
            message={`${result.advertisedName ?? result.deviceId}: ${inspectionErrorCopy(result.error)}`}
          />
        ) : null}
        <InlineError message={enrollError ? inspectionErrorCopy(enrollError) : null} />
        {result?.manifest ? (
          <View style={styles.preview}>
            <AccessoryCompatibilityNotice
              compatibility={result.manifest.compatibility}
              supportedVersions={result.manifest.supportedVersions}
            />
            {result.manifest.capabilities.map((capability) => (
              <AccessoryCapabilityRow key={capability.id} capability={capability} />
            ))}
            <Button
              label={`Add ${result.manifest.name}`}
              onPress={() => onAdd(result.deviceId)}
              loading={enrolling === result.deviceId}
              disabled={enrolling !== null}
              testID="accessory-add"
            />
          </View>
        ) : null}
      </View>
      {devices.length > 0 ? (
        <SettingsCard>
          {devices.map((device) => (
            <DeviceRow
              key={device.id}
              id={device.id}
              icon={AccessoryIcon}
              accent={theme.palette.teal.color}
              name={device.name ?? 'Unnamed accessory'}
              rssi={device.rssi}
              onPress={() => {
                if (!inspecting && !enrolling) void onSelect(device.id)
              }}
            />
          ))}
        </SettingsCard>
      ) : scanning ? (
        <Text variant="body" tone="dim" style={styles.empty}>
          Accessories will appear here as they are found
        </Text>
      ) : null}
    </Page>
  )
}

const styles = StyleSheet.create({
  list: { flexGrow: 1 },
  header: { gap: theme.space.md },
  statusLine: { flexDirection: 'row', alignItems: 'center', gap: theme.space.sm },
  preview: { gap: theme.space.sm },
  empty: {
    textAlign: 'center',
    marginTop: 40,
  },
})
