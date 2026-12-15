import { useState } from 'react'
import { RefreshControl, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { router } from 'expo-router'
import { useUser } from '@clerk/expo'
import { CloudArrowUpIcon, PathIcon, WifiHighIcon } from 'phosphor-react-native'
import { openAppUpdate, setSyncRidesEnabled, setSyncWifiOnly, triggerSync } from 'vescape-core'

import { PageScrollView } from '@/components/base/PageScrollView'
import { Text } from '@/components/base/Text'
import { Switch } from '@/components/controls/Switch'
import { IconHero } from '@/components/settings/IconHero'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { SettingsRow } from '@/components/settings/SettingsRow'
import { SettingsSectionTitle } from '@/components/settings/SettingsSectionTitle'
import { theme } from '@/constants/theme'
import { useResolvedColor, useResolvedNeutralColors } from '@/hooks/useTheme'
import { SyncStatusPanel } from '@/modules/profile/components/SyncStatusPanel'
import { useDeviceAccountReady } from '@/modules/profile/hooks/useDeviceAccountReady'
import type { SyncProblemAction } from '@/modules/profile/lib/syncRoute'
import { useSyncStatusStore } from '@/modules/profile/store/syncStatusStore'
import { routes } from '@/navigation/routes'

export default function SyncSettingsScreen() {
  const neutral = useResolvedNeutralColors()
  const refreshColor = useResolvedColor(theme.settingsIcon.sync)
  const { isSignedIn } = useUser()
  const deviceReady = useDeviceAccountReady()
  const signedIn = Boolean(isSignedIn) || deviceReady
  const status = useSyncStatusStore((s) => s.status)
  const setStatus = useSyncStatusStore((s) => s.setStatus)
  const [wifiPending, setWifiPending] = useState(false)
  const [ridesPending, setRidesPending] = useState(false)
  const [runningAction, setRunningAction] = useState<SyncProblemAction | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const isSignedOut = !signedIn || status?.activity === 'signedOut'
  const ridesOn = status?.ridesSyncEnabled ?? false
  const wifiOnly = status?.wifiOnly ?? false

  const setWifiOnly = async (next: boolean) => {
    if (wifiPending) return
    setWifiPending(true)
    setError(null)
    try {
      setStatus(await setSyncWifiOnly(next))
    } catch {
      setError('Could not update Wi-Fi sync preference.')
    } finally {
      setWifiPending(false)
    }
  }

  const setRides = async (next: boolean) => {
    if (ridesPending) return
    setRidesPending(true)
    setError(null)
    try {
      setStatus(await setSyncRidesEnabled(next))
    } catch {
      setError('Could not update ride sync preference.')
    } finally {
      setRidesPending(false)
    }
  }

  const startSync = async () => {
    setError(null)
    try {
      await triggerSync()
    } catch {
      setError('Could not start sync.')
    }
  }

  const runAction = async (action: SyncProblemAction) => {
    if (runningAction) return
    if (action === 'signIn') {
      router.push(routes.signIn)
      return
    }
    if (action === 'update') {
      openAppUpdate()
      return
    }
    setRunningAction(action)
    try {
      if (action === 'mobileData') await setWifiOnly(false)
      else await startSync()
    } finally {
      setRunningAction(null)
    }
  }

  const refresh = async () => {
    if (isSignedOut) return
    setRefreshing(true)
    try {
      await startSync()
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: neutral.bg }]} edges={[]}>
      <PageScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          isSignedOut ? undefined : (
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void refresh()}
              tintColor={refreshColor}
              colors={[refreshColor]}
            />
          )
        }
      >
        <IconHero
          icon={CloudArrowUpIcon}
          description="Keep a copy of your boards, settings and rides on the server."
        />

        <SyncStatusPanel
          signedIn={signedIn}
          status={status}
          runningAction={runningAction}
          onAction={(action) => void runAction(action)}
        />

        {error ? <Text style={styles.error}>{error}</Text> : null}

        <SettingsSectionTitle>What syncs</SettingsSectionTitle>
        <SettingsCard>
          <View style={isSignedOut && styles.dim}>
            <SettingsRow
              focusId="sync-rides-enabled"
              icon={PathIcon}
              iconColor={theme.palette.orange.color}
              label="Rides and favorites"
              hint="Includes routes and locations"
              onPress={isSignedOut ? undefined : () => void setRides(!ridesOn)}
              right={
                <View pointerEvents="none">
                  <Switch
                    value={ridesOn}
                    pending={ridesPending}
                    disabled={isSignedOut}
                    onValueChange={(next) => void setRides(next)}
                    accessibilityLabel="Sync rides and favorites"
                    testID="sync-rides-enabled-switch"
                  />
                </View>
              }
            />
          </View>
          <View style={(isSignedOut || !ridesOn) && styles.dim}>
            <SettingsRow
              focusId="sync-wifi-only"
              icon={WifiHighIcon}
              iconColor={theme.palette.sky.color}
              label="Wi-Fi only"
              hint="Rides wait for Wi-Fi"
              onPress={isSignedOut || !ridesOn ? undefined : () => void setWifiOnly(!wifiOnly)}
              right={
                <View pointerEvents="none">
                  <Switch
                    value={wifiOnly}
                    pending={wifiPending}
                    disabled={isSignedOut || !ridesOn}
                    onValueChange={(next) => void setWifiOnly(next)}
                    accessibilityLabel="Sync rides over Wi-Fi only"
                    testID="sync-wifi-only-switch"
                  />
                </View>
              }
            />
          </View>
        </SettingsCard>
        <Text style={styles.footnote}>Boards and settings always sync while you’re signed in.</Text>
      </PageScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    padding: 16,
    gap: 8,
  },
  error: {
    color: theme.status.error.text,
    fontSize: 12,
    textAlign: 'center',
  },
  dim: {
    opacity: 0.4,
  },
  footnote: {
    color: theme.neutral.textMuted,
    fontSize: 12,
    lineHeight: 17,
    paddingHorizontal: 16,
  },
})
