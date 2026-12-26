import { BoardPill, type BoardPillAccessory } from '@/modules/board/components/BoardPill'
import type { BoardIssues } from '@/modules/board/hooks/useBoardIssues'
import { useBleStore } from '@/modules/board/store/bleStore'
import type { Board } from '@/modules/board/store/boardStore'
import { showDevControls } from '@/config/env'

interface ConnectedBoardPillProps {
  maxWidth: number
  activeBoard: Board | undefined
  bleStatus: string
  issues: BoardIssues
  onOpenWarnings: () => void
  onOpenFaults: () => void
  onOpenSelector: () => void
  onDisconnect: () => void
  onConnect?: () => void
  accessory?: BoardPillAccessory
}

export function ConnectedBoardPill({
  activeBoard,
  issues,
  onOpenWarnings,
  onOpenFaults,
  ...props
}: ConnectedBoardPillProps) {
  const recording = useBleStore((s) => s.recordDebugSession)
  const setRecording = useBleStore((s) => s.setRecordDebugSession)

  return (
    <BoardPill
      {...props}
      name={activeBoard?.name ?? null}
      onStopRecording={showDevControls && recording ? () => setRecording(false) : undefined}
      warning={
        issues.warningsEnabled && issues.severity
          ? { severity: issues.severity, onPress: onOpenWarnings }
          : undefined
      }
      fault={issues.faultsEnabled && issues.faultCount > 0 ? { onPress: onOpenFaults } : undefined}
    />
  )
}
