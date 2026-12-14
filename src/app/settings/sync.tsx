import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { router } from 'expo-router'
import { useUser } from '@clerk/expo'
import {
  ArrowsClockwiseIcon,
  CheckCircleIcon,
  ClockCounterClockwiseIcon,
  CloudArrowUpIcon,
  CloudSlashIcon,
  CloudWarningIcon,
  PathIcon,
  WarningCircleIcon,
  WifiHighIcon,
  type Icon,
} from 'phosphor-react-native'
import {
  setSyncRidesEnabled,
  setSyncWifiOnly,
  triggerSync,
  type SyncStatusSnapshot,
} from 'vescape-core'

import { Button } from '@/components/base/Button'
import { PageScrollView } from '@/components/base/PageScrollView'
import { Text } from '@/components/base/Text'
import { Switch } from '@/components/controls/Switch'
import { IconHero } from '@/components/settings/IconHero'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { SettingsRow } from '@/components/settings/SettingsRow'
import { SettingsSectionTitle } from '@/components/settings/SettingsSectionTitle'
import { theme, type ThemeColor } from '@/constants/theme'
import { DASH, fmtTimeAgo } from '@/helpers/format'
import { useResolvedNeutralColors } from '@/hooks/useTheme'
import { useDeviceAccountReady } from '@/modules/profile/hooks/useDeviceAccountReady'
import {
  backupProgressFraction,
  backupSlotFromSyncStatus,
  syncPendingSummaryText,
  syncStatusDetail,
  syncStatusTitle,
} from '@/modules/profile/lib/backupSlot'
import { useSyncStatusStore } from '@/modules/profile/store/syncStatusStore'
import { routes } from '@/navigation/routes'

function statusVisual(
  signedIn: boolean,
  status: SyncStatusSnapshot | null,
): { icon: Icon; color: ThemeColor } {
  if (!signedIn || status?.activity === 'signedOut') {
    return { icon: CloudSlashIcon, color: theme.neutral.textMuted }
  }
  if (!status) {
    return { icon: ArrowsClockwiseIcon, color: theme.settingsIcon.sync }
  }
  switch (status.activity) {
    case 'upToDate':
      return { icon: CheckCircleIcon, color: theme.status.success.color }
    case 'pending':
    case 'syncing':
      return { icon: ArrowsClockwiseIcon, color: theme.settingsIcon.sync }
    case 'waitingForWifi':
      return { icon: WifiHighIcon, color: theme.palette.sky.color }
    case 'offline':
      return { icon: CloudSlashIcon, color: theme.neutral.textMuted }
    case 'serverUnreachable':
      return { icon: CloudWarningIcon, color: theme.status.warning.color }
    case 'paused':
      return { icon: WarningCircleIcon, color: theme.status.warning.color }
  }
}

export default function SyncSettingsScreen() {
  const neutral = useResolvedNeutralColors()
  const { isSignedIn } = useUser()
  const deviceReady = useDeviceAccountReady()
  const signedIn = Boolean(isSignedIn) || deviceReady
  const status = useSyncStatusStore((s) => s.status)
  const setStatus = useSyncStatusStore((s) => s.setStatus)
  const [wifiPending, setWifiPending] = useState(false)
  const [ridesPending, setRidesPending] = useState(false)
  const [triggerPending, setTriggerPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const slot = backupSlotFromSyncStatus(signedIn, status)
  const progress = backupProgressFraction(slot)
  const visual = statusVisual(signedIn, status)
  const isSignedOut = !signedIn || status?.activity === 'signedOut'
  const isPaused = status?.activity === 'paused'
  const needsSignIn = isSignedOut || (isPaused && status?.pauseReason === 'authentication')
  const isActivelyUploading = status?.syncing === true

  const handleToggleWifiOnly = async (next: boolean) => {
    if (wifiPending) return
    setWifiPending(true)
    setError(null)
    try {
      const updated = await setSyncWifiOnly(next)
      setStatus(updated)
    } catch {
      setError('Could not update Wi-Fi sync preference.')
    } finally {
      setWifiPending(false)
    }
  }

  const handleToggleRides = async (next: boolean) => {
    if (ridesPending) return
    setRidesPending(true)
    setError(null)
    try {
      const updated = await setSyncRidesEnabled(next)
      setStatus(updated)
    } catch {
      setError('Could not update ride sync preference.')
    } finally {
      setRidesPending(false)
    }
  }

  const handleTriggerSync = async () => {
    if (triggerPending || isSignedOut) return
    setTriggerPending(true)
    setError(null)
    try {
      await triggerSync()
    } catch {
      setError('Could not start sync.')
    } finally {
      setTriggerPending(false)
    }
  }

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: neutral.bg }]} edges={[]}>
      <PageScrollView contentContainerStyle={styles.content}>
        <IconHero
          icon={ArrowsClockwiseIcon}
          description="Sync your boards, settings, and ride history with your Vescape account."
        />

        {error ? <Text style={styles.error}>{error}</Text> : null}

        <SettingsSectionTitle>Status</SettingsSectionTitle>
        <SettingsCard>
          <SettingsRow
            icon={visual.icon}
            iconColor={visual.color}
            label={syncStatusTitle(signedIn, status)}
            hint={syncStatusDetail(signedIn, status)}
          >
            {progress != null ? (
              <View style={[styles.progressTrack, { backgroundColor: neutral.surfaceDeep }]}>
                <View style={[styles.progressFill, { width: `${Math.round(progress * 100)}%` }]} />
              </View>
            ) : null}
          </SettingsRow>
          <SettingsRow
            icon={ClockCounterClockwiseIcon}
            iconColor={theme.palette.purple.color}
            label="Last sync"
            hint={
              isSignedOut
                ? DASH
                : status?.lastSyncedAtMs != null
                  ? fmtTimeAgo(status.lastSyncedAtMs)
                  : 'Not yet'
            }
          />
          <SettingsRow
            icon={CloudArrowUpIcon}
            iconColor={theme.palette.teal.color}
            label="Pending upload"
            hint={
              isSignedOut
                ? DASH
                : syncPendingSummaryText(status?.pendingRows ?? 0, status?.pendingBytes ?? 0)
            }
          />
        </SettingsCard>

        {needsSignIn ? (
          <Button
            label="Sign in"
            onPress={() => router.push(routes.signIn)}
            style={styles.actionButton}
          />
        ) : (
          <Button
            label={isActivelyUploading ? 'Syncing...' : isPaused ? 'Retry sync' : 'Sync now'}
            icon={ArrowsClockwiseIcon}
            loading={triggerPending || isActivelyUploading}
            disabled={triggerPending || isActivelyUploading}
            onPress={() => void handleTriggerSync()}
            style={styles.actionButton}
          />
        )}

        <SettingsSectionTitle>Preferences</SettingsSectionTitle>
        <SettingsCard>
          <SettingsRow
            focusId="sync-rides-enabled"
            icon={PathIcon}
            iconColor={theme.palette.orange.color}
            label="Sync rides & favorites"
            hint="Upload ride routes, locations, and favorites from this phone"
            onPress={() => void handleToggleRides(!(status?.ridesSyncEnabled ?? false))}
            right={
              <View pointerEvents="none">
                <Switch
                  value={status?.ridesSyncEnabled ?? false}
                  pending={ridesPending}
                  onValueChange={(next) => void handleToggleRides(next)}
                  accessibilityLabel="Sync rides & favorites"
                  testID="sync-rides-enabled-switch"
                />
              </View>
            }
          />
          <SettingsRow
            focusId="sync-wifi-only"
            icon={WifiHighIcon}
            iconColor={theme.palette.sky.color}
            label="Sync over Wi-Fi only"
            hint="Wait for Wi-Fi before uploading rides and favorites on this phone"
            onPress={() => void handleToggleWifiOnly(!(status?.wifiOnly ?? false))}
            right={
              <View pointerEvents="none">
                <Switch
                  value={status?.wifiOnly ?? false}
                  pending={wifiPending}
                  onValueChange={(next) => void handleToggleWifiOnly(next)}
                  accessibilityLabel="Sync over Wi-Fi only"
                  testID="sync-wifi-only-switch"
                />
              </View>
            }
          />
        </SettingsCard>
        <Text style={styles.footnote}>
          Boards and app settings sync automatically while you are signed in. Ride routes,
          locations, and favorites sync only when enabled, and follow Wi-Fi only.
        </Text>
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
  actionButton: {
    marginTop: 4,
  },
  footnote: {
    color: theme.neutral.textMuted,
    fontSize: 12,
    lineHeight: 17,
    paddingHorizontal: 16,
  },
  progressTrack: {
    marginLeft: 58,
    marginRight: 14,
    marginTop: -6,
    marginBottom: 14,
    height: 3,
    borderRadius: 999,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: theme.settingsIcon.sync,
  },
})
