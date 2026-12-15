import { useState } from 'react'
import { RefreshControl, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { router } from 'expo-router'
import { useUser } from '@clerk/expo'
import { CloudArrowUpIcon, PathIcon, WifiHighIcon } from 'phosphor-react-native'
import {
  openAppUpdate,
  setSyncEnabled,
  setSyncRidesEnabled,
  setSyncWifiOnly,
  triggerSync,
} from 'vescape-core'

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
  const [syncPending, setSyncPending] = useState(false)
  const [runningAction, setRunningAction] = useState<SyncProblemAction | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const isSignedOut = !signedIn || status?.activity === 'signedOut'
  const syncOn = status?.syncEnabled ?? true
  const ridesLocked = isSignedOut || !syncOn
  const ridesOn = status?.ridesSyncEnabled ?? false
  const wifiLocked = ridesLocked || !ridesOn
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

  const setSync = async (next: boolean) => {
    if (syncPending) return
    setSyncPending(true)
    setError(null)
    try {
      setStatus(await setSyncEnabled(next))
    } catch {
      setError('Could not update sync preference.')
    } finally {
      setSyncPending(false)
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
    if (isSignedOut || !syncOn) return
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
          isSignedOut || !syncOn ? undefined : (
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
              focusId="sync-enabled"
              icon={CloudArrowUpIcon}
              iconColor={theme.settingsIcon.sync}
              label="Sync"
              hint="Boards and settings"
              onPress={isSignedOut ? undefined : () => void setSync(!syncOn)}
              right={
                <View pointerEvents="none">
                  <Switch
                    value={syncOn}
                    pending={syncPending}
                    disabled={isSignedOut}
                    onValueChange={(next) => void setSync(next)}
                    accessibilityLabel="Sync"
                    testID="sync-enabled-switch"
                  />
                </View>
              }
            />
          </View>
          <View style={ridesLocked && styles.dim}>
            <SettingsRow
              focusId="sync-rides-enabled"
              icon={PathIcon}
              iconColor={theme.palette.orange.color}
              label="Rides and favorites"
              hint="Includes routes and locations"
              onPress={ridesLocked ? undefined : () => void setRides(!ridesOn)}
              right={
                <View pointerEvents="none">
                  <Switch
                    value={ridesOn}
                    pending={ridesPending}
                    disabled={ridesLocked}
                    onValueChange={(next) => void setRides(next)}
                    accessibilityLabel="Sync rides and favorites"
                    testID="sync-rides-enabled-switch"
                  />
                </View>
              }
            />
          </View>
          <View style={wifiLocked && styles.dim}>
            <SettingsRow
              focusId="sync-wifi-only"
              icon={WifiHighIcon}
              iconColor={theme.palette.sky.color}
              label="Wi-Fi only"
              hint="Rides wait for Wi-Fi"
              onPress={wifiLocked ? undefined : () => void setWifiOnly(!wifiOnly)}
              right={
                <View pointerEvents="none">
                  <Switch
                    value={wifiOnly}
                    pending={wifiPending}
                    disabled={wifiLocked}
                    onValueChange={(next) => void setWifiOnly(next)}
                    accessibilityLabel="Sync rides over Wi-Fi only"
                    testID="sync-wifi-only-switch"
                  />
                </View>
              }
            />
          </View>
        </SettingsCard>
        <Text style={styles.footnote}>Turn off Sync to keep everything only on this phone.</Text>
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
