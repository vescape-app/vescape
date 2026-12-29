import { useCallback, useState } from 'react'

import { BoardPill, type BoardPillAccessory } from '@/modules/board/components/BoardPill'
import type { BoardIssues } from '@/modules/board/hooks/useBoardIssues'
import {
  boardPowerOffFeedback,
  type BoardPowerOffFeedback,
} from '@/modules/board/lib/boardPowerOffFeedback'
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
  onPowerOffFeedback?: (feedback: BoardPowerOffFeedback) => void
  accessory?: BoardPillAccessory
}

export function ConnectedBoardPill({
  activeBoard,
  issues,
  onOpenWarnings,
  onOpenFaults,
  onPowerOffFeedback,
  ...props
}: ConnectedBoardPillProps) {
  const recording = useBleStore((s) => s.recordDebugSession)
  const setRecording = useBleStore((s) => s.setRecordDebugSession)
  const powerOffSupported = useBleStore((s) => s.powerOffSupported)
  const powerOff = useBleStore((s) => s.powerOff)
  const [poweringOff, setPoweringOff] = useState(false)

  const handlePowerOff = useCallback(() => {
    if (poweringOff) return
    setPoweringOff(true)
    void powerOff().then((outcome) => {
      setPoweringOff(false)
      onPowerOffFeedback?.(boardPowerOffFeedback(outcome))
    })
  }, [onPowerOffFeedback, powerOff, poweringOff])

  return (
    <BoardPill
      {...props}
      name={activeBoard?.name ?? null}
      onPowerOff={powerOffSupported ? handlePowerOff : undefined}
      poweringOff={poweringOff}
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
