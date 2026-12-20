import { useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import Constants from 'expo-constants'
import { router, type Href } from 'expo-router'
import {
  ArrowFatLinesUpIcon,
  ArrowsClockwiseIcon,
  CloudArrowUpIcon,
  CloudSlashIcon,
  TrashIcon,
  BluetoothConnectedIcon,
  CheckCircleIcon,
  DatabaseIcon,
  LifebuoyIcon,
  WatchIcon,
  WrenchIcon,
  type Icon,
} from 'phosphor-react-native'
import { openAppUpdate, setSyncPlacesEnabled, setSyncRidesEnabled } from 'vescape-core'

import { Button } from '@/components/base/Button'
import { Text } from '@/components/base/Text'
import { VescapeWordmark } from '@/components/base/VescapeWordmark'
import { LinkWidget } from '@/components/widgets/LinkWidget'
import { useResolvedSecondaryWidgetSurface } from '@/components/widgets/widgetSurface'
import { AccountPill } from '@/modules/profile/components/AccountPill'
import { RidesSyncBanner } from '@/modules/profile/components/RidesSyncBanner'
import { DASH, fmtCompactCount, fmtTimeAgo, formatBytes } from '@/helpers/format'
import { backupProgressFraction, type BackupSlot } from '@/modules/profile/lib/backupSlot'
import { useSyncStatusStore } from '@/modules/profile/store/syncStatusStore'
import { selectAvailableUpdate } from '@/modules/release/lib/availableUpdate'
import { useAppStatusStore } from '@/modules/release/store/appStatusStore'
import { useDatabaseSize } from '@/modules/settings/hooks/useDatabaseSize'
import {
  maintenanceFailed,
  maintenanceProgress,
  type MaintenanceProgress,
} from '@/modules/settings/lib/maintenance'
import { useMaintenanceStore } from '@/modules/settings/store/maintenanceStore'
import { useSettingsStore } from '@/modules/settings/store/settingsStore'
import { ThemePicker } from '@/modules/settings/components/ThemePicker'
import { routes } from '@/navigation/routes'
import { theme, type ThemeColor } from '@/constants/theme'
import { useResolvedNeutralColors } from '@/hooks/useTheme'

const appVersion = Constants.expoConfig?.version ?? DASH

interface Shortcut {
  icon: Icon
  accent: ThemeColor
  label: string
  hint: string
  route: Href
}

const SHORTCUTS: Shortcut[] = [
  {
    icon: BluetoothConnectedIcon,
    accent: theme.settingsIcon.automation,
    label: 'Automation',
    hint: 'Auto start, auto connect, and recording',
    route: routes.settingsAutomation,
  },
  {
    icon: WatchIcon,
    accent: theme.settingsIcon.watch,
    label: 'Watch',
    hint: 'Push rate and what the wrist shows',
    route: routes.settingsWatch,
  },
]

interface SettingsSheetProps {
  backup: BackupSlot
  onNavigate: () => void
}

export function SettingsSheet({ backup, onNavigate }: SettingsSheetProps) {
  const neutral = useResolvedNeutralColors()
  const secondarySurface = useResolvedSecondaryWidgetSurface()
  const dbSize = useDatabaseSize().bytes
  const maintenanceState = useMaintenanceStore((s) => s.state)
  const maintenance = maintenanceProgress(maintenanceState)
  const maintenanceHasFailed = maintenanceFailed(maintenanceState)
  const appStatus = useAppStatusStore((s) => s.status)
  const availableUpdate = selectAvailableUpdate(appStatus)
  const syncStatus = useSyncStatusStore((s) => s.status)
  const setSyncStatus = useSyncStatusStore((s) => s.setStatus)
  const ridesBannerDismissed = useSettingsStore((s) => s.syncRidesBannerDismissed)
  const setSetting = useSettingsStore((s) => s.set)
  const [enablingRides, setEnablingRides] = useState(false)
  const [ridesError, setRidesError] = useState<string | null>(null)
  const showRidesBanner =
    backup.kind !== 'signedOut' &&
    backup.kind !== 'unavailable' &&
    backup.kind !== 'off' &&
    backup.kind !== 'deleting' &&
    syncStatus != null &&
    !syncStatus.ridesSyncEnabled &&
    !syncStatus.placesSyncEnabled &&
    !ridesBannerDismissed

  const enableRidesSync = async () => {
    if (enablingRides) return
    setEnablingRides(true)
    setRidesError(null)
    try {
      setSyncStatus(await setSyncRidesEnabled(true))
      setSyncStatus(await setSyncPlacesEnabled(true))
    } catch {
      setRidesError('Could not turn on sync. Try again in Settings → Sync.')
    } finally {
      setEnablingRides(false)
    }
  }

  const go = (route: Href) => {
    onNavigate()
    router.push(route)
  }

  return (
    <View testID="settings-sheet" style={styles.list}>
      <View style={styles.hero}>
        <VescapeWordmark width={170} />
        <AccountPill onNavigate={onNavigate} />
      </View>

      <View style={[styles.strip, secondarySurface]}>
        <BackupCell
          backup={backup}
          onSignIn={() => go(routes.signIn)}
          onOpenSync={() => go(routes.settingsSync)}
        />
        <View style={[styles.stripDivider, { backgroundColor: neutral.border }]} />
        <StripCell
          icon={availableUpdate ? ArrowFatLinesUpIcon : CheckCircleIcon}
          accent={availableUpdate ? theme.settingsIcon.update : theme.status.success.color}
          value={`v${appVersion}`}
          label={availableUpdate ? 'Update ready' : 'Up to date'}
          onPress={() => go(routes.settingsReleaseNotes)}
          accessibilityLabel="Release notes"
        />
        <View style={[styles.stripDivider, { backgroundColor: neutral.border }]} />
        <StorageCell
          bytes={dbSize}
          progress={maintenance}
          failed={maintenanceHasFailed}
          onPress={() => go(routes.settingsDatabase)}
        />
      </View>

      {showRidesBanner ? (
        <RidesSyncBanner
          enabling={enablingRides}
          error={ridesError}
          onEnable={() => void enableRidesSync()}
          onDismiss={() => void setSetting('syncRidesBannerDismissed', true)}
        />
      ) : null}

      <ThemePicker />

      {availableUpdate ? (
        <Button
          label={`Update to v${availableUpdate.latestVersion}`}
          icon={ArrowFatLinesUpIcon}
          onPress={openAppUpdate}
          style={styles.updateButton}
          accessibilityLabel={`Update Vescape to version ${availableUpdate.latestVersion}`}
        />
      ) : null}

      {SHORTCUTS.map((s) => (
        <LinkWidget
          key={s.label}
          icon={s.icon}
          accent={s.accent}
          label={s.label}
          hint={s.hint}
          onPress={() => go(s.route)}
        />
      ))}

      <LinkWidget
        icon={WrenchIcon}
        accent={theme.settingsIcon.advanced}
        label="More settings"
        hint="Sounds, map, devices, and more"
        onPress={() => go(routes.settings)}
      />

      <Button
        testID="settings-report-problem"
        label="Report a problem"
        icon={LifebuoyIcon}
        iconColor={theme.palette.orange.color}
        iconWeight="duotone"
        variant="primary"
        onPress={() => go(routes.reportProblem)}
        style={styles.reportButton}
      />
    </View>
  )
}

function BackupCell({
  backup,
  onSignIn,
  onOpenSync,
}: {
  backup: BackupSlot
  onSignIn: () => void
  onOpenSync: () => void
}) {
  const accent = theme.settingsIcon.sync

  if (backup.kind === 'signedOut') {
    return (
      <StripCell
        icon={CloudArrowUpIcon}
        accent={theme.neutral.textMuted}
        value="Sync"
        label="No account"
        dim
        onPress={onSignIn}
        accessibilityLabel="Sign in to sync your rides"
      />
    )
  }

  if (backup.kind === 'off') {
    return (
      <StripCell
        icon={CloudSlashIcon}
        accent={theme.neutral.textMuted}
        value="Sync"
        label="Off"
        dim
        onPress={onOpenSync}
        accessibilityLabel="Sync is off"
      />
    )
  }

  if (backup.kind === 'deleting') {
    return (
      <StripCell
        icon={TrashIcon}
        accent={theme.status.error.color}
        value="Deleting"
        label="From the server"
        onPress={onOpenSync}
        accessibilityLabel="Deleting the server copy"
      />
    )
  }

  if (backup.kind === 'unavailable') {
    return (
      <StripCell
        icon={CloudArrowUpIcon}
        accent={theme.neutral.textMuted}
        value="Sync"
        label="Unavailable"
        dim
        accessibilityLabel="Sync is not available in this build"
      />
    )
  }

  if (backup.kind === 'idle') {
    return (
      <StripCell
        icon={CloudArrowUpIcon}
        accent={accent}
        value="Synced"
        label={backup.lastSyncedAtMs != null ? fmtTimeAgo(backup.lastSyncedAtMs) : 'Up to date'}
        onPress={onOpenSync}
        accessibilityLabel="Sync is up to date"
      />
    )
  }

  if (backup.kind === 'pending') {
    return (
      <StripCell
        icon={CloudArrowUpIcon}
        accent={accent}
        value="Waiting"
        label={`${fmtCompactCount(backup.pendingRows)} pending`}
        onPress={onOpenSync}
        accessibilityLabel={`Waiting to sync, ${backup.pendingRows} items pending`}
      />
    )
  }

  if (backup.kind === 'waitingForWifi') {
    return (
      <StripCell
        icon={CloudArrowUpIcon}
        accent={accent}
        value="Wi-Fi only"
        label={
          backup.pendingRows > 0
            ? `${fmtCompactCount(backup.pendingRows)} pending`
            : 'Rides on Wi-Fi'
        }
        onPress={onOpenSync}
        accessibilityLabel={
          backup.pendingRows > 0
            ? `Waiting for Wi-Fi, ${backup.pendingRows} items pending`
            : 'Waiting for Wi-Fi to sync rides'
        }
      />
    )
  }

  if (backup.kind === 'offline') {
    return (
      <StripCell
        icon={CloudArrowUpIcon}
        accent={theme.neutral.textMuted}
        value="Offline"
        label={`${fmtCompactCount(backup.pendingRows)} pending`}
        onPress={onOpenSync}
        accessibilityLabel={`Offline, ${backup.pendingRows} items pending`}
      />
    )
  }

  if (backup.kind === 'serverUnreachable') {
    return (
      <StripCell
        icon={CloudArrowUpIcon}
        accent={theme.status.warning.color}
        value="No server"
        label={
          backup.pendingRows > 0 ? `${fmtCompactCount(backup.pendingRows)} pending` : 'Will retry'
        }
        onPress={onOpenSync}
        accessibilityLabel={
          backup.pendingRows > 0
            ? `Can't reach server, ${backup.pendingRows} items pending`
            : "Can't reach server"
        }
      />
    )
  }

  if (backup.kind === 'paused') {
    return (
      <StripCell
        icon={CloudArrowUpIcon}
        accent={theme.status.warning.color}
        value="Paused"
        label={
          backup.pendingRows > 0 ? `${fmtCompactCount(backup.pendingRows)} pending` : 'Needs action'
        }
        dot={theme.status.warning.color}
        onPress={onOpenSync}
        accessibilityLabel="Sync is paused"
      />
    )
  }

  if (backup.total <= 0) {
    return (
      <StripCell
        icon={ArrowsClockwiseIcon}
        accent={accent}
        value="Syncing"
        valueColor={accent}
        label={backup.downloaded > 0 ? `${fmtCompactCount(backup.downloaded)} pulled` : 'Checking'}
        onPress={onOpenSync}
        accessibilityLabel={
          backup.downloaded > 0
            ? `Syncing, ${backup.downloaded} items downloaded`
            : 'Checking for changes'
        }
      />
    )
  }

  return (
    <StripCell
      icon={ArrowsClockwiseIcon}
      accent={accent}
      value={`${fmtCompactCount(backup.current)}/${fmtCompactCount(backup.total)}`}
      valueColor={accent}
      progress={backupProgressFraction(backup) ?? undefined}
      onPress={onOpenSync}
      accessibilityLabel={`Syncing, ${backup.current} of ${backup.total} items`}
    />
  )
}

interface StorageCellProps {
  bytes: number | null
  progress: MaintenanceProgress | null
  failed: boolean
  onPress?: () => void
}

export function StorageCell({ bytes, progress, failed, onPress }: StorageCellProps) {
  const accent = theme.settingsIcon.database
  const value = progress
    ? `${Math.round((progress.fraction ?? 0) * 100)}%`
    : bytes != null
      ? formatBytes(bytes)
      : DASH
  return (
    <StripCell
      icon={DatabaseIcon}
      accent={accent}
      value={value}
      valueColor={progress ? accent : undefined}
      label={progress ? 'Updating' : 'Storage'}
      dot={failed ? theme.status.warning.color : undefined}
      onPress={onPress}
      accessibilityLabel={
        progress
          ? `Database and storage, ${progress.statusLine}`
          : failed
            ? 'Database and storage, ride data update failed'
            : 'Database and storage'
      }
    />
  )
}

interface StripCellProps {
  icon: Icon
  accent: ThemeColor
  value: string
  label?: string
  valueColor?: ThemeColor
  progress?: number
  dot?: ThemeColor
  dim?: boolean
  onPress?: () => void
  accessibilityLabel: string
}

function StripCell({
  icon: IconComponent,
  accent,
  value,
  label,
  valueColor,
  progress,
  dot,
  dim,
  onPress,
  accessibilityLabel,
}: StripCellProps) {
  return (
    <Pressable
      style={({ pressed }) => [
        styles.stripCell,
        dim && styles.dim,
        pressed && onPress ? { opacity: theme.interaction.pressedOpacity } : null,
      ]}
      onPress={onPress}
      disabled={!onPress}
      accessibilityLabel={accessibilityLabel}
    >
      <View>
        <IconComponent size={18} color={accent} weight="duotone" />
        {dot ? <View style={[styles.dot, { backgroundColor: dot }]} /> : null}
      </View>
      <Text
        style={[styles.stripValue, valueColor ? { color: valueColor } : null]}
        numberOfLines={1}
      >
        {value}
      </Text>
      {progress != null ? (
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${Math.round(progress * 100)}%` }]} />
        </View>
      ) : null}
      {label ? <Text style={styles.stripLabel}>{label}</Text> : null}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  list: {
    gap: 12,
  },
  hero: {
    alignItems: 'center',
    gap: 22,
    paddingTop: 24,
    paddingBottom: 10,
  },
  dim: {
    opacity: 0.5,
  },
  dot: {
    position: 'absolute',
    top: -2,
    right: -4,
    width: 7,
    height: 7,
    borderRadius: 999,
  },
  strip: {
    flexDirection: 'row',
    alignItems: 'stretch',
    marginBottom: 10,
    overflow: 'hidden',
  },
  stripCell: {
    flex: 1,
    alignItems: 'center',
    gap: 3,
    paddingVertical: 14,
    paddingHorizontal: 4,
  },
  stripDivider: {
    width: StyleSheet.hairlineWidth * 2,
  },
  stripValue: {
    color: theme.neutral.textPrimary,
    fontSize: 14,
    fontWeight: '800',
  },
  stripLabel: {
    color: theme.neutral.textMuted,
    fontSize: 11,
    fontWeight: '600',
  },
  progressTrack: {
    height: 4,
    width: 56,
    marginTop: 4,
    marginBottom: 2,
    borderRadius: 999,
    overflow: 'hidden',
    backgroundColor: theme.palette.cyan.bg,
    borderWidth: 1,
    borderColor: theme.palette.cyan.border,
  },
  progressFill: {
    height: '100%',
    backgroundColor: theme.settingsIcon.sync,
  },
  updateButton: {
    backgroundColor: theme.status.upgrade.color,
  },
  reportButton: {
    alignSelf: 'center',
    paddingHorizontal: 18,
  },
})
