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
  type SyncStatusSnapshot,
} from 'vescape-core'

import { IconButton } from '@/components/base/IconButton'
import { InlineError } from '@/components/base/InlineError'
import { PageScrollView } from '@/components/base/PageScrollView'
import { Switch } from '@/components/controls/Switch'
import { EdgeDrawer } from '@/components/overlays/EdgeDrawer'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { SettingsRow } from '@/components/settings/SettingsRow'
import { SettingsSectionTitle } from '@/components/settings/SettingsSectionTitle'
import { theme } from '@/constants/theme'
import { useAsyncAction } from '@/hooks/useAsyncAction'
import { useResolvedColor, useResolvedNeutralColors } from '@/hooks/useTheme'
import { SyncDeleteForm } from '@/modules/profile/components/SyncDeleteForm'
import { SyncStatusPanel } from '@/modules/profile/components/SyncStatusPanel'
import { useDeviceAccountReady } from '@/modules/profile/hooks/useDeviceAccountReady'
import type { SyncProblemAction } from '@/modules/profile/lib/syncRoute'
import { useSyncStatusStore } from '@/modules/profile/store/syncStatusStore'
import { useSettingsStore } from '@/modules/settings/store/settingsStore'
import { routes } from '@/navigation/routes'

type SyncAction = 'enabled' | 'rides' | 'places' | 'wifi' | 'retry' | 'refresh' | 'delete'

export default function SyncSettingsScreen() {
  const navigation = useNavigation()
  const neutral = useResolvedNeutralColors()
  const refreshColor = useResolvedColor(theme.settingsIcon.sync)
  const { isSignedIn } = useUser()
  const deviceReady = useDeviceAccountReady()
  const signedIn = Boolean(isSignedIn) || deviceReady
  const status = useSyncStatusStore((s) => s.status)
  const setStatus = useSyncStatusStore((s) => s.setStatus)
  const { run, pendingKeys, error } = useAsyncAction<SyncAction>()
  const wifiPending = pendingKeys.includes('wifi')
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

  const save = (key: SyncAction, write: () => Promise<SyncStatusSnapshot>, failure: string) =>
    void run(async () => setStatus(await write()), failure, key)

  const deleteServerCopy = (scope: SyncDeleteScope) => {
    setDeleteOpen(false)
    void setSetting('syncRidesBannerDismissed', true)
    save(
      'delete',
      () => deleteSyncServerCopy(scope),
      'Could not delete from the server. Check your connection and try again.',
    )
  }
  const setWifiOnly = (next: boolean) =>
    save('wifi', () => setSyncWifiOnly(next), 'Could not update Wi-Fi sync preference.')
  const setSync = (next: boolean) =>
    save('enabled', () => setSyncEnabled(next), 'Could not update sync preference.')
  const setRides = (next: boolean) =>
    save('rides', () => setSyncRidesEnabled(next), 'Could not update ride sync preference.')
  const setPlaces = (next: boolean) =>
    save('places', () => setSyncPlacesEnabled(next), 'Could not update place sync preference.')
  const startSync = (key: 'retry' | 'refresh') =>
    void run(triggerSync, 'Could not start sync.', key)

  const runAction = (action: SyncProblemAction) => {
    if (action === 'signIn') router.push(routes.signIn)
    else if (action === 'update') openAppUpdate()
    else if (action === 'mobileData') setWifiOnly(false)
    else startSync('retry')
  }

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: neutral.bg }]} edges={[]}>
      <PageScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          ridesLocked ? undefined : (
            <RefreshControl
              refreshing={pendingKeys.includes('refresh')}
              onRefresh={() => startSync('refresh')}
              tintColor={refreshColor}
              colors={[refreshColor]}
            />
          )
        }
      >
        <View style={styles.status}>
          <SyncStatusPanel
            signedIn={signedIn}
            status={status}
            runningAction={
              wifiPending ? 'mobileData' : pendingKeys.includes('retry') ? 'retry' : null
            }
            onAction={runAction}
          />
        </View>

        <InlineError message={error} align="center" />

        <SettingsSectionTitle>What syncs</SettingsSectionTitle>
        <SettingsCard>
          <View style={syncLocked && styles.dim}>
            <SettingsRow
              focusId="sync-enabled"
              icon={CloudArrowUpIcon}
              iconColor={theme.settingsIcon.sync}
              label="Sync"
              hint="Boards and settings"
              onPress={syncLocked ? undefined : () => setSync(!syncOn)}
              right={
                <View pointerEvents="none">
                  <Switch
                    value={syncOn}
                    pending={pendingKeys.includes('enabled')}
                    disabled={syncLocked}
                    onValueChange={setSync}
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
              onPress={ridesLocked ? undefined : () => setRides(!ridesOn)}
              right={
                <View pointerEvents="none">
                  <Switch
                    value={ridesOn}
                    pending={pendingKeys.includes('rides')}
                    disabled={ridesLocked}
                    onValueChange={setRides}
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
              iconColor={theme.settingsIcon.places}
              label="Places"
              hint="Home, Work and privacy zones"
              onPress={ridesLocked ? undefined : () => setPlaces(!placesOn)}
              right={
                <View pointerEvents="none">
                  <Switch
                    value={placesOn}
                    pending={pendingKeys.includes('places')}
                    disabled={ridesLocked}
                    onValueChange={setPlaces}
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
              onPress={wifiLocked ? undefined : () => setWifiOnly(!wifiOnly)}
              right={
                <View pointerEvents="none">
                  <Switch
                    value={wifiOnly}
                    pending={wifiPending}
                    disabled={wifiLocked}
                    onValueChange={setWifiOnly}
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
        <SyncDeleteForm onDelete={deleteServerCopy} />
      </EdgeDrawer>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  status: {
    paddingTop: 24,
    paddingBottom: 16,
  },
  container: {
    flex: 1,
  },
  content: {
    padding: 16,
    gap: 8,
  },
  dim: {
    opacity: 0.4,
  },
})
