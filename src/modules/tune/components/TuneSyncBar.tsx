import {
  ArrowCounterClockwiseIcon,
  ArrowsClockwiseIcon,
  CheckIcon,
  DownloadSimpleIcon,
  type Icon,
  PencilSimpleIcon,
  UploadSimpleIcon,
  WarningCircleIcon,
} from 'phosphor-react-native'

import { Button } from '@/components/base/Button'
import { FloatingAction, type FloatingActionStatus } from '@/components/controls/FloatingAction'
import { theme, type ThemeColor } from '@/constants/theme'
import { formatDriftSummary, type SyncBarState } from '@/modules/tune/lib/syncBarState'

interface TuneSyncBarProps {
  state: SyncBarState | null
  onSave: () => void
  onSaveAndSync: () => void
  onRetryPendingSync: () => void
  onDiscardPendingSync: () => void
  onSync: () => void
  onUpdateTune: () => void
  onDiscard: () => void
  onRetryConfig: () => void
}

interface BarAction {
  label: string
  icon: Icon
  accent?: ThemeColor
  onPress: () => void
}

interface BarConfig {
  status?: FloatingActionStatus
  actions: BarAction[]
}

export function TuneSyncBar({ state, ...handlers }: TuneSyncBarProps) {
  if (!state) return null
  const config = barConfig(state, handlers)
  if (!config) return null

  return (
    <FloatingAction status={config.status} testID="tune-sync-bar">
      {config.actions.map((action) => (
        <Button
          key={action.label}
          label={action.label}
          icon={action.icon}
          accent={action.accent}
          variant="secondary"
          onPress={action.onPress}
        />
      ))}
    </FloatingAction>
  )
}

function barConfig(
  state: SyncBarState,
  handlers: Omit<TuneSyncBarProps, 'state'>,
): BarConfig | null {
  const discard = (onPress: () => void): BarAction => ({
    label: 'Discard',
    icon: ArrowCounterClockwiseIcon,
    onPress,
  })
  const retryConfig: BarAction = {
    label: 'Retry',
    icon: ArrowsClockwiseIcon,
    onPress: handlers.onRetryConfig,
  }
  const unsaved = {
    text: `${state.dirtyCount} unsaved ${plural(state.dirtyCount, 'field')}`,
    icon: PencilSimpleIcon,
    color: WARNING.text,
  }

  switch (state.variant) {
    case 'loading_config':
    case 'up_to_date':
    case 'connect_to_sync':
      return null
    case 'config_error':
      return {
        status: {
          text: 'Board config not read',
          detail: state.configError,
          icon: WarningCircleIcon,
          color: WARNING.text,
        },
        actions: [{ ...retryConfig, accent: WARNING.color }],
      }
    case 'save_later':
      return {
        status: state.configError
          ? { ...unsaved, detail: `Board config not read: ${state.configError}` }
          : undefined,
        actions: [
          state.configError ? retryConfig : discard(handlers.onDiscard),
          { label: 'Save', icon: CheckIcon, accent: WARNING.color, onPress: handlers.onSave },
        ],
      }
    case 'save_and_sync':
      return {
        status:
          state.diffCount > 0
            ? {
                ...unsaved,
                detail: `${state.diffCount} other ${state.diffCount === 1 ? 'field differs' : 'fields differ'} from board, not sent`,
              }
            : undefined,
        actions: [
          discard(handlers.onDiscard),
          {
            label: 'Save & sync',
            icon: CheckIcon,
            accent: WARNING.color,
            onPress: handlers.onSaveAndSync,
          },
        ],
      }
    case 'retry_sync': {
      const count = state.pendingSyncCount ?? 1
      return {
        status: {
          text: `${count} ${plural(count, 'change')} not sent to board`,
          detail: 'Saved to profile · retry without overwriting other settings',
          icon: WarningCircleIcon,
          color: WARNING.text,
        },
        actions: [
          discard(handlers.onDiscardPendingSync),
          {
            label: 'Retry sync',
            icon: ArrowsClockwiseIcon,
            accent: WARNING.color,
            onPress: handlers.onRetryPendingSync,
          },
        ],
      }
    }
    case 'sync_with_board':
      return {
        status: {
          text: `${state.diffCount} ${state.diffCount === 1 ? 'field differs' : 'fields differ'} from board`,
          detail: formatDriftSummary(state.diffLabels),
          icon: ArrowsClockwiseIcon,
          color: theme.palette.sky.text,
        },
        actions: [
          { label: 'Update tune', icon: DownloadSimpleIcon, onPress: handlers.onUpdateTune },
          {
            label: 'Send to board',
            icon: UploadSimpleIcon,
            accent: theme.palette.sky.color,
            onPress: handlers.onSync,
          },
        ],
      }
    case 'saving':
      return {
        status: { text: 'Saving…', loading: true, color: theme.palette.sky.text },
        actions: [],
      }
    case 'syncing':
      return {
        status: { text: 'Syncing to board…', loading: true, color: theme.palette.green.text },
        actions: [],
      }
  }
}

function plural(count: number, noun: string): string {
  return count === 1 ? noun : `${noun}s`
}

const WARNING = theme.status.warning
