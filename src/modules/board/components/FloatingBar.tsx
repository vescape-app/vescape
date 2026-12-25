import { router } from 'expo-router'
import {
  ArrowsClockwiseIcon,
  BluetoothSlashIcon,
  BluetoothXIcon,
  PauseIcon,
  PlusCircleIcon,
  RecordIcon,
  StopIcon,
  WarningCircleIcon,
  WatchIcon,
  type Icon,
} from 'phosphor-react-native'
import { useCallback } from 'react'
import type { LinkIntegrity } from 'vescape-core'
import { useShallow } from 'zustand/react/shallow'

import {
  FloatingActionPill,
  FloatingBarFrame,
  FloatingStatusPill,
  type FloatingStatusPillModel,
} from '@/components/controls/FloatingBar'
import { routes } from '@/navigation/routes'
import type { Board } from '@/modules/board/store/boardStore'
import { useBleStore } from '@/modules/board/store/bleStore'
import { getConnectChoice, type ConnectChoice } from '@/modules/board/lib/connectChoice'
import { getConnectedLinkIntegrityWarning } from '@/modules/board/lib/boardLinkIntegrity'
import { theme, type ThemeColor } from '@/constants/theme'

interface FloatingBarProps {
  bleStatus: string
  boards: Board[]
  activeBoard: Board | undefined
  onStopScan: () => void
  onRetryConnect: () => void
  onSwitchBoard: (id: string) => void
  onTakeOver: (id: string) => void
  bottomOffset?: number
}

const ALERT_CONFIG = {
  warning: {
    bg: theme.control.background,
    border: theme.status.warning.border,
    text: theme.control.text,
    btnBg: theme.status.warning.color,
  },
  error: {
    bg: theme.control.background,
    border: theme.status.error.border,
    text: theme.control.text,
    btnBg: theme.status.error.color,
  },
  upgrade: {
    bg: theme.control.background,
    border: theme.status.upgrade.border,
    text: theme.control.text,
    btnBg: theme.status.upgrade.color,
  },
} as const

interface SpinnerPill {
  kind: 'spinner'
  icon?: Icon
  text: string
  color: ThemeColor
  onPress: () => void
}
interface ActionPill {
  kind: 'action'
  icon: Icon
  text: string
  config: (typeof ALERT_CONFIG)[keyof typeof ALERT_CONFIG]
  onPress: () => void
}
type StatusPill = SpinnerPill | ActionPill

function canToggleRecording(status: string): boolean {
  return status === 'connected'
}

function getWatchPill(
  status: string,
  choice: ConnectChoice | null,
  onCancel: () => void,
  onTakeOver: (id: string) => void,
): StatusPill | null {
  if (status === 'connected' || status === 'stale') return null
  if (choice?.kind === 'takingOver')
    return {
      kind: 'spinner',
      text: choice.text,
      color: theme.palette.sky.color,
      onPress: onCancel,
    }
  if (choice?.kind === 'takeOver')
    return {
      kind: 'action',
      icon: WatchIcon,
      text: choice.text,
      config: ALERT_CONFIG.warning,
      onPress: () => onTakeOver(choice.boardId),
    }
  return null
}

function getStatusPill(
  status: string,
  scanStatus: string,
  linkIntegrity: LinkIntegrity,
  board: Board | undefined,
  connectChoice: ConnectChoice | null,
  onStopScan: () => void,
  onRetryConnect: () => void,
  onSwitchBoard: (id: string) => void,
  onTakeOver: (id: string) => void,
): StatusPill | null {
  const watchPill = getWatchPill(status, connectChoice, onStopScan, onTakeOver)
  if (watchPill) return watchPill
  if (!board)
    return {
      kind: 'action',
      icon: PlusCircleIcon,
      text: 'Add a new board',
      config: ALERT_CONFIG.warning,
      onPress: () => router.push(routes.addBoard),
    }
  if (!board.link)
    return {
      kind: 'action',
      icon: BluetoothSlashIcon,
      text: 'Link the board',
      config: ALERT_CONFIG.warning,
      onPress: () => router.push({ pathname: routes.addBoardScan, params: { boardId: board.id } }),
    }
  if (scanStatus === 'scanning' && status === 'idle')
    return {
      kind: 'spinner',
      text: 'Searching…',
      color: theme.palette.sky.color,
      onPress: onStopScan,
    }
  if (status === 'discovering')
    return {
      kind: 'spinner',
      text: 'Discovering…',
      color: theme.palette.sky.color,
      onPress: onStopScan,
    }
  if (status === 'subscribing')
    return {
      kind: 'spinner',
      text: 'Subscribing…',
      color: theme.palette.sky.color,
      onPress: onStopScan,
    }
  if (status === 'waiting_for_telemetry')
    return {
      kind: 'spinner',
      text: 'Waiting for telemetry…',
      color: theme.palette.sky.color,
      onPress: onStopScan,
    }
  if (status === 'reconnecting')
    return {
      kind: 'spinner',
      text: 'Reconnecting…',
      color: theme.palette.sky.color,
      onPress: onStopScan,
    }
  if (status === 'rescanning')
    return {
      kind: 'spinner',
      text: 'Searching…',
      color: theme.palette.sky.color,
      onPress: onStopScan,
    }
  if (status === 'disconnecting')
    return {
      kind: 'spinner',
      text: 'Disconnecting…',
      color: theme.palette.sky.color,
      onPress: onStopScan,
    }
  if (status === 'connecting')
    return {
      kind: 'spinner',
      text: 'Connecting…',
      color: theme.palette.sky.color,
      onPress: onStopScan,
    }
  const linkWarning = getConnectedLinkIntegrityWarning(status, linkIntegrity)
  if (linkWarning)
    return {
      kind: 'action',
      icon: linkWarning.severity === 'error' ? WarningCircleIcon : ArrowsClockwiseIcon,
      text: linkWarning.severity === 'error' ? 'Re-link the board' : 'Update the board link',
      config: ALERT_CONFIG.upgrade,
      onPress: () => router.push({ pathname: routes.editBoardLink, params: { boardId: board.id } }),
    }
  if (status === 'stale')
    return {
      kind: 'spinner',
      icon: WarningCircleIcon,
      text: 'Telemetry stale',
      color: theme.status.error.color,
      onPress: onStopScan,
    }
  if (status === 'idle' && connectChoice) {
    return {
      kind: 'action',
      icon: BluetoothSlashIcon,
      text: connectChoice.text,
      config: ALERT_CONFIG.warning,
      onPress:
        connectChoice.kind === 'switch'
          ? () => onSwitchBoard(connectChoice.boardId)
          : onRetryConnect,
    }
  }
  if (status === 'error')
    return {
      kind: 'action',
      icon: BluetoothXIcon,
      text: 'Retry connection',
      config: ALERT_CONFIG.error,
      onPress: onRetryConnect,
    }
  return null
}

export function FloatingBar({
  bleStatus,
  boards,
  activeBoard,
  onStopScan,
  onRetryConnect,
  onSwitchBoard,
  onTakeOver,
  bottomOffset = 16,
}: FloatingBarProps) {
  const {
    recording,
    paused,
    recordingFailure,
    scanStatus,
    linkIntegrity,
    reach,
    watchSession,
    start,
    stop,
  } = useBleStore(
    useShallow((s) => ({
      recording: s.telemetryRecordingEnabled,
      paused: s.telemetryRecordingPaused,
      recordingFailure: s.recordingFailure,
      scanStatus: s.scanStatus,
      linkIntegrity: s.linkIntegrity,
      reach: s.reach,
      watchSession: s.watchSession,
      start: s.startTelemetryRecording,
      stop: s.stopTelemetryRecording,
    })),
  )

  const toggleRecord = useCallback(() => {
    if (!recording && !canToggleRecording(bleStatus)) return
    if (recording) {
      stop()
    } else {
      start()
    }
  }, [bleStatus, recording, start, stop])

  const pill = getStatusPill(
    bleStatus,
    scanStatus,
    linkIntegrity,
    activeBoard,
    activeBoard ? getConnectChoice(activeBoard, boards, reach, watchSession) : null,
    onStopScan,
    onRetryConnect,
    onSwitchBoard,
    onTakeOver,
  )
  const uiPill: FloatingStatusPillModel | null =
    pill?.kind === 'spinner'
      ? {
          kind: 'spinner',
          icon: pill.icon,
          text: pill.text,
          color: pill.color,
          onPress: pill.onPress,
          testID: 'floating-bar-status',
          cancelTestID: 'floating-bar-cancel',
        }
      : pill
        ? {
            kind: 'action',
            icon: pill.icon,
            text: pill.text,
            bg: pill.config.bg,
            border: pill.config.border,
            textColor: pill.config.text,
            buttonBg: pill.config.btnBg,
            onPress: pill.onPress,
            testID: 'floating-bar-connect',
          }
        : null

  return (
    <FloatingBarFrame bottomOffset={bottomOffset}>
      {uiPill ? <FloatingStatusPill pill={uiPill} /> : null}
      <FloatingActionPill
        icon={recording ? (paused ? PauseIcon : StopIcon) : RecordIcon}
        label={recording ? (paused ? 'PAUSED' : 'STOP') : 'REC'}
        active={recording}
        paused={paused}
        disabled={!recording && (!canToggleRecording(bleStatus) || recordingFailure != null)}
        onPress={toggleRecord}
        testID="floating-bar-record"
      />
    </FloatingBarFrame>
  )
}
