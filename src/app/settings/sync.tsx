import { useLayoutEffect, useRef, useState } from 'react'
import { RefreshControl, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { router, useNavigation } from 'expo-router'
import { useUser } from '@clerk/expo'
import {
  BookmarkSimpleIcon,
  CloudArrowUpIcon,
  DotsThreeIcon,
  PathIcon,
  TrashIcon,
  WifiHighIcon,
} from 'phosphor-react-native'
import {
  deleteSyncServerCopy,
  openAppUpdate,
  setSyncEnabled,
  setSyncPlacesEnabled,
  setSyncRidesEnabled,
  setSyncWifiOnly,
  triggerSync,
  type SyncDeleteScope,
} from 'vescape-core'

import { IconButton } from '@/components/base/IconButton'
import { PageScrollView } from '@/components/base/PageScrollView'
import { Text } from '@/components/base/Text'
import { Switch } from '@/components/controls/Switch'
import { EdgeDrawer } from '@/components/overlays/EdgeDrawer'
import { IconHero } from '@/components/settings/IconHero'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { SettingsRow } from '@/components/settings/SettingsRow'
import { SettingsSectionTitle } from '@/components/settings/SettingsSectionTitle'
import { theme } from '@/constants/theme'
import { useResolvedColor, useResolvedNeutralColors } from '@/hooks/useTheme'
import { SyncDeleteForm } from '@/modules/profile/components/SyncDeleteForm'
import { SyncStatusPanel } from '@/modules/profile/components/SyncStatusPanel'
import { useDeviceAccountReady } from '@/modules/profile/hooks/useDeviceAccountReady'
import type { SyncProblemAction } from '@/modules/profile/lib/syncRoute'
import { useSyncStatusStore } from '@/modules/profile/store/syncStatusStore'
import { useSettingsStore } from '@/modules/settings/store/settingsStore'
import { routes } from '@/navigation/routes'

export default function SyncSettingsScreen() {
  const navigation = useNavigation()
  const neutral = useResolvedNeutralColors()
  const refreshColor = useResolvedColor(theme.settingsIcon.sync)
  const { isSignedIn } = useUser()
  const deviceReady = useDeviceAccountReady()
  const signedIn = Boolean(isSignedIn) || deviceReady
  const status = useSyncStatusStore((s) => s.status)
  const setStatus = useSyncStatusStore((s) => s.setStatus)
  const [wifiPending, setWifiPending] = useState(false)
  const [ridesPending, setRidesPending] = useState(false)
  const [placesPending, setPlacesPending] = useState(false)
  const [syncPending, setSyncPending] = useState(false)
  const [runningAction, setRunningAction] = useState<SyncProblemAction | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const setSetting = useSettingsStore((s) => s.set)
  const deleteAnchorRef = useRef<View>(null)
  const [deleteOpen, setDeleteOpen] = useState(false)

  const isSignedOut = !signedIn || status?.activity === 'signedOut'
  const syncOn = status?.syncEnabled ?? true
  const deleting = status?.activity === 'deleting'
  const syncLocked = isSignedOut || deleting
  const ridesLocked = syncLocked || !syncOn
  const ridesOn = status?.ridesSyncEnabled ?? false
  const placesOn = status?.placesSyncEnabled ?? false
  const wifiLocked = ridesLocked || !ridesOn
  const wifiOnly = status?.wifiOnly ?? false

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: isSignedOut
        ? undefined
        : () => (
            <View ref={deleteAnchorRef} collapsable={false}>
              <IconButton
                icon={DotsThreeIcon}
                disabled={deleting}
                onPress={() => setDeleteOpen(true)}
                accessibilityLabel="Delete from server"
                testID="sync-delete-open"
              />
            </View>
          ),
    })
  }, [navigation, isSignedOut, deleting])

  const deleteServerCopy = async (scope: SyncDeleteScope) => {
    setDeleteOpen(false)
    setError(null)
    void setSetting('syncRidesBannerDismissed', true)
    try {
      setStatus(await deleteSyncServerCopy(scope))
    } catch {
      setError('Could not delete from the server. Check your connection and try again.')
    }
  }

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

  const setPlaces = async (next: boolean) => {
    if (placesPending) return
    setPlacesPending(true)
    setError(null)
    try {
      setStatus(await setSyncPlacesEnabled(next))
    } catch {
      setError('Could not update place sync preference.')
    } finally {
      setPlacesPending(false)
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
    if (ridesLocked) return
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
          ridesLocked ? undefined : (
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
          description="Keep a copy of your boards, settings, rides and places on the server."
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
          <View style={syncLocked && styles.dim}>
            <SettingsRow
              focusId="sync-enabled"
              icon={CloudArrowUpIcon}
              iconColor={theme.settingsIcon.sync}
              label="Sync"
              hint="Boards and settings"
              onPress={syncLocked ? undefined : () => void setSync(!syncOn)}
              right={
                <View pointerEvents="none">
                  <Switch
                    value={syncOn}
                    pending={syncPending}
                    disabled={syncLocked}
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
          <View style={ridesLocked && styles.dim}>
            <SettingsRow
              focusId="sync-places-enabled"
              icon={BookmarkSimpleIcon}
              iconColor={theme.palette.violet.color}
              label="Places"
              hint="Home, Work and privacy zones"
              onPress={ridesLocked ? undefined : () => void setPlaces(!placesOn)}
              right={
                <View pointerEvents="none">
                  <Switch
                    value={placesOn}
                    pending={placesPending}
                    disabled={ridesLocked}
                    onValueChange={(next) => void setPlaces(next)}
                    accessibilityLabel="Sync places"
                    testID="sync-places-enabled-switch"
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
      </PageScrollView>

      <EdgeDrawer
        visible={deleteOpen}
        triggerRef={deleteAnchorRef}
        title="Delete from server"
        icon={TrashIcon}
        iconColor={theme.status.error.color}
        onClose={() => setDeleteOpen(false)}
      >
        <SyncDeleteForm onDelete={(scope) => void deleteServerCopy(scope)} />
      </EdgeDrawer>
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
})
