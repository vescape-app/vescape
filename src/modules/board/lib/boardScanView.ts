import type { BoardPhase, ScanStatus } from 'vescape-core'

import type { PermissionStatus } from '@/modules/settings/hooks/usePermissions'

export type BoardScanView =
  'found' | 'bluetooth-off' | 'blocked' | 'busy' | 'error' | 'none' | 'searching'

const SCAN_READY_PHASES: BoardPhase[] = ['idle', 'error']

export function boardSessionBlocksScan(phase: BoardPhase): boolean {
  return !SCAN_READY_PHASES.includes(phase)
}

export function boardScanView({
  permission,
  scanStatus,
  boardPhase,
  boardCount,
  waitedLong,
}: {
  permission: PermissionStatus
  scanStatus: ScanStatus
  boardPhase: BoardPhase
  boardCount: number
  waitedLong: boolean
}): BoardScanView {
  if (boardSessionBlocksScan(boardPhase)) return 'busy'
  if (boardCount > 0) return 'found'
  if (permission === 'denied' || scanStatus === 'unauthorized') return 'blocked'
  if (scanStatus === 'bluetooth-off') return 'bluetooth-off'
  if (scanStatus === 'error') return 'error'
  return waitedLong ? 'none' : 'searching'
}
