import { useCallback, useEffect, useMemo, useState } from 'react'
import { AppState } from 'react-native'
import { useShallow } from 'zustand/react/shallow'

import { canScanForBoards } from '@/modules/board/lib/boardScan'
import {
  boardScanView,
  boardSessionBlocksScan,
  type BoardScanView,
} from '@/modules/board/lib/boardScanView'
import { trackRadarBlips, type RadarBlip } from '@/modules/board/lib/pairRadar'
import { NUS_SERVICE_UUID, useBleStore, type ScannedDevice } from '@/modules/board/store/bleStore'
import { usePermissions } from '@/modules/settings/hooks/usePermissions'

const NO_BOARD_AFTER_MS = 8000

export interface UseBoardScan {
  view: BoardScanView
  boards: ScannedDevice[]
  others: ScannedDevice[]
  blips: RadarBlip[]
  error: string | undefined
  rescan: () => void
}

export function useBoardScan(): UseBoardScan {
  const { status: permission, request, refresh } = usePermissions()
  const { devices, error, scanStatus, boardPhase, startScan, stopScan } = useBleStore(
    useShallow((state) => ({
      devices: state.devices,
      error: state.error,
      scanStatus: state.scanStatus,
      boardPhase: state.status,
      startScan: state.startScan,
      stopScan: state.stopScan,
    })),
  )
  const [waitedLong, setWaitedLong] = useState(false)
  const [blips, setBlips] = useState<RadarBlip[]>([])
  const canScan = canScanForBoards(permission)
  const sessionBusy = boardSessionBlocksScan(boardPhase)
  const scanning = scanStatus === 'scanning'

  useEffect(() => {
    void request()
  }, [request])

  useEffect(() => {
    if (canScanForBoards(permission)) startScan()
    return () => stopScan()
  }, [permission, sessionBusy, startScan, stopScan])

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return
      void refresh()
      if (canScan && useBleStore.getState().scanStatus === 'idle') startScan()
    })
    return () => subscription.remove()
  }, [canScan, refresh, startScan])

  useEffect(() => {
    if (!scanning) return
    const timer = setTimeout(() => setWaitedLong(true), NO_BOARD_AFTER_MS)
    return () => {
      clearTimeout(timer)
      setWaitedLong(false)
    }
  }, [scanning])

  const { boards, others } = useMemo(() => {
    const isBoard = (device: ScannedDevice) =>
      device.serviceUUIDs.some((uuid) => uuid.toLowerCase() === NUS_SERVICE_UUID)
    return {
      boards: devices.filter(isBoard),
      others: devices.filter((device) => !isBoard(device)),
    }
  }, [devices])

  const nextBlips = trackRadarBlips(blips, boards)
  if (nextBlips !== blips) setBlips(nextBlips)

  const rescan = useCallback(() => startScan(), [startScan])

  return {
    view: boardScanView({
      permission,
      scanStatus,
      boardPhase,
      boardCount: boards.length,
      waitedLong,
    }),
    boards,
    others,
    blips: nextBlips,
    error,
    rescan,
  }
}
