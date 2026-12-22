import { StyleSheet, View } from 'react-native'
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ArrowsClockwiseIcon,
  CheckIcon,
  CloudCheckIcon,
  CloudSlashIcon,
  CloudWarningIcon,
  DeviceMobileIcon,
  DownloadSimpleIcon,
  HardDrivesIcon,
  LockKeyIcon,
  PauseIcon,
  TrashIcon,
  WarningIcon,
  WifiHighIcon,
  WifiSlashIcon,
  type Icon,
} from 'phosphor-react-native'
import type { SyncStatusSnapshot } from 'vescape-core'

import { ActionCard } from '@/components/base/ActionCard'
import { TransferRoute, type TransferTone } from '@/components/base/TransferRoute'
import { theme } from '@/constants/theme'
import {
  SYNC_PROBLEM_ACTION_LABELS,
  syncRouteView,
  type SyncProblem,
  type SyncProblemAction,
  type SyncRouteIcon,
  type SyncTone,
} from '@/modules/profile/lib/syncRoute'

const TONES: Record<SyncTone, TransferTone> = {
  ok: theme.status.success,
  busy: theme.palette.cyan,
  wait: theme.palette.sky,
  warn: theme.status.warning,
  off: { color: theme.neutral.textMuted, text: theme.neutral.textSecondary },
  danger: theme.status.error,
}

const ICONS: Record<SyncRouteIcon | SyncProblem['icon'], Icon> = {
  synced: CheckIcon,
  up: ArrowUpIcon,
  down: ArrowDownIcon,
  checking: ArrowsClockwiseIcon,
  wifi: WifiHighIcon,
  offline: WifiSlashIcon,
  server: CloudWarningIcon,
  login: LockKeyIcon,
  update: DownloadSimpleIcon,
  tooLarge: WarningIcon,
  paused: PauseIcon,
  phoneOnly: CloudSlashIcon,
  safe: CloudCheckIcon,
  trash: TrashIcon,
}

interface SyncStatusPanelProps {
  signedIn: boolean
  status: SyncStatusSnapshot | null
  onAction: (action: SyncProblemAction) => void
  runningAction?: SyncProblemAction | null
  nowMs?: number
}

export function SyncStatusPanel({
  signedIn,
  status,
  onAction,
  runningAction = null,
  nowMs,
}: SyncStatusPanelProps) {
  const route = syncRouteView(signedIn, status, nowMs)
  const problem = route.problem
  const action = problem?.action
  return (
    <View style={styles.panel}>
      <TransferRoute
        testID="sync-status-route"
        from={DeviceMobileIcon}
        to={HardDrivesIcon}
        icon={ICONS[route.icon]}
        tone={TONES[route.tone]}
        fromTone={TONES[route.phoneTone ?? route.tone]}
        link={route.link}
        status={route.status}
        detail={route.detail || undefined}
        fromLit={route.phoneLit}
        toLit={route.serverLit}
      />
      {problem ? (
        <ActionCard
          testID="sync-status-problem"
          icon={ICONS[problem.icon]}
          accent={TONES[problem.tone].color}
          title={problem.title}
          message={problem.message}
          action={
            action
              ? {
                  label: SYNC_PROBLEM_ACTION_LABELS[action],
                  onPress: () => onAction(action),
                  loading: runningAction === action,
                  testID: `sync-status-${action}`,
                }
              : undefined
          }
        />
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  panel: {
    gap: 16,
  },
})
