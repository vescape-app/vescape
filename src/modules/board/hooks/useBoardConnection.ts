import { useCallback, useRef } from 'react'
import { router } from 'expo-router'
import { useShallow } from 'zustand/react/shallow'

import { useBoardStore } from '@/modules/board/store/boardStore'
import { useBleStore } from '@/modules/board/store/bleStore'
import { routes } from '@/navigation/routes'
import { boardNeedsLink } from '@/modules/board/lib/boardTransport'
import { switchAndConnect, switchBoard } from '@/modules/board/lib/boardSwitch'

function isBoardBusy(status: string): boolean {
  return (
    status === 'connecting' ||
    status === 'discovering' ||
    status === 'subscribing' ||
    status === 'connected' ||
    status === 'stale' ||
    status === 'waiting_for_telemetry' ||
    status === 'reconnecting' ||
    status === 'rescanning' ||
    status === 'disconnecting'
  )
}

export function useBoardConnection() {
  const boardSwitchInFlight = useRef<Promise<void> | null>(null)
  const { boards, activeBoardId, setActiveBoard, adoptSelectedBoard } = useBoardStore(
    useShallow((s) => ({
      boards: s.boards,
      activeBoardId: s.activeBoardId,
      setActiveBoard: s.setActiveBoard,
      adoptSelectedBoard: s.adoptSelectedBoard,
    })),
  )
  const {
    status: bleStatus,
    nativeStateReady,
    stopScan,
    connect,
    takeOverFromWatch,
    disconnect,
    stopTelemetryRecording,
  } = useBleStore(
    useShallow((s) => ({
      status: s.status,
      nativeStateReady: s.nativeStateReady,
      stopScan: s.stopScan,
      connect: s.connect,
      takeOverFromWatch: s.takeOverFromWatch,
      disconnect: s.disconnect,
      stopTelemetryRecording: s.stopTelemetryRecording,
    })),
  )

  const activeBoard = boards.find((b) => b.id === activeBoardId)

  const runBoardSwitch = useCallback(async (start: () => Promise<void>) => {
    if (boardSwitchInFlight.current) return

    const switching = start()
    boardSwitchInFlight.current = switching
    try {
      await switching
    } finally {
      if (boardSwitchInFlight.current === switching) {
        boardSwitchInFlight.current = null
      }
    }
  }, [])

  const handleSelectBoard = useCallback(
    (id: string) =>
      runBoardSwitch(() =>
        switchBoard(activeBoardId, id, { stopTelemetryRecording, disconnect, setActiveBoard }),
      ),
    [activeBoardId, disconnect, runBoardSwitch, setActiveBoard, stopTelemetryRecording],
  )

  const handleSwitchAndConnect = useCallback(
    (id: string) =>
      runBoardSwitch(() =>
        switchAndConnect(id, {
          adoptSelectedBoard,
          connect,
          activeBoardId: () => useBoardStore.getState().activeBoardId,
          nativeSelectedBoardId: () => useBleStore.getState().selectedBoardId,
        }),
      ),
    [adoptSelectedBoard, connect, runBoardSwitch],
  )

  const handleAddBoard = useCallback(() => {
    router.push(routes.addBoard)
  }, [])

  const handleCancel = useCallback(() => {
    const { status, watchSession } = useBleStore.getState()
    if (isBoardBusy(status) || watchSession?.takingOver) {
      void disconnect()
    } else {
      stopScan()
    }
  }, [stopScan, disconnect])

  const handleRetryConnect = useCallback(() => {
    if (!activeBoard || boardSwitchInFlight.current) return
    if (boardNeedsLink(activeBoard)) {
      router.push({ pathname: routes.editBoardLink, params: { boardId: activeBoard.id } })
      return
    }
    void connect(activeBoard.id)
  }, [activeBoard, connect])

  const handleTakeOver = useCallback(
    (id: string) => {
      if (id !== activeBoardId) setActiveBoard(id)
      void takeOverFromWatch(id)
    },
    [activeBoardId, setActiveBoard, takeOverFromWatch],
  )

  return {
    boards,
    activeBoard,
    activeBoardId,
    nativeStateReady,
    bleStatus,
    handleSelectBoard,
    handleSwitchAndConnect,
    handleAddBoard,
    handleCancel,
    handleRetryConnect,
    handleTakeOver,
  }
}
