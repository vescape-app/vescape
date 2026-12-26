import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { BatteryConfig } from 'vescape-core'

import { getBatterySummary } from '@/modules/board/lib/boardSetup'
import type { Board } from '@/modules/board/store/boardStore'
import { useAsyncAction } from '@/hooks/useAsyncAction'
import { errorMessage } from '@/helpers/error'

export function useEditBoardForm({
  board,
  updateBoard,
}: {
  board: Board | undefined
  updateBoard: (board: Board) => Promise<void>
}) {
  const boardRef = useRef<Board | undefined>(board)
  const syncedBoardIdRef = useRef<string | null>(null)
  const [name, setName] = useState(board?.name ?? '')
  const nameAction = useAsyncAction()
  const linkAction = useAsyncAction()

  useEffect(() => {
    boardRef.current = board
    if (!board || syncedBoardIdRef.current === board.id) return

    setName(board.name)
    syncedBoardIdRef.current = board.id
  }, [board])

  const saveBoard = useCallback(
    async (patch: Partial<Pick<Board, 'name' | 'batteryConfig' | 'link'>>) => {
      const current = boardRef.current
      if (!current) return
      const next = { ...current, ...patch }
      boardRef.current = next
      try {
        await updateBoard(next)
      } catch (error) {
        if (boardRef.current === next) boardRef.current = current
        throw error
      }
    },
    [updateBoard],
  )

  const battery = board?.batteryConfig ?? null
  const batterySummary = useMemo(() => getBatterySummary(battery), [battery])

  const saveName = async (value: string) => {
    setName(value)
    const saved = await nameAction.run(
      () => saveBoard({ name: value.trim() }),
      (cause) => errorMessage(cause, 'Could not save the board name. Try again.'),
    )
    if (!saved) setName(boardRef.current?.name ?? '')
  }

  const saveBattery = (batteryConfig: BatteryConfig) => saveBoard({ batteryConfig })

  const unlink = () =>
    linkAction.run(
      () => saveBoard({ link: null }),
      (cause) => errorMessage(cause, 'Could not unlink the board. Try again.'),
    )

  return {
    name,
    battery,
    batterySummary,
    nameSaving: nameAction.pending,
    nameError: nameAction.error,
    linkSaving: linkAction.pending,
    linkError: linkAction.error,
    clearLinkError: linkAction.clearError,
    saveName,
    saveBattery,
    unlink,
  }
}
