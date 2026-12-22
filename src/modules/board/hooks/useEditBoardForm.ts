import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { BatteryConfig } from 'vescape-core'

import { getBatterySummary } from '@/modules/board/lib/boardSetup'
import type { Board } from '@/modules/board/store/boardStore'

type SaveKind = 'info' | 'battery' | 'link'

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
  const [saving, setSaving] = useState<SaveKind | null>(null)

  useEffect(() => {
    boardRef.current = board
    if (!board || syncedBoardIdRef.current === board.id) return

    setName(board.name)
    syncedBoardIdRef.current = board.id
  }, [board])

  const saveBoard = useCallback(
    async (patch: Partial<Pick<Board, 'name' | 'batteryConfig' | 'link'>>, kind: SaveKind) => {
      const current = boardRef.current
      if (!current) return
      const next = { ...current, ...patch }
      boardRef.current = next
      setSaving(kind)
      try {
        await updateBoard(next)
      } catch (error) {
        if (boardRef.current === next) boardRef.current = current
        throw error
      } finally {
        setSaving(null)
      }
    },
    [updateBoard],
  )

  const battery = board?.batteryConfig ?? null
  const batterySummary = useMemo(() => getBatterySummary(battery), [battery])

  const saveName = useCallback(
    async (value: string) => {
      setName(value)
      await saveBoard({ name: value.trim() }, 'info')
    },
    [saveBoard],
  )

  const saveBattery = useCallback(
    (batteryConfig: BatteryConfig) => saveBoard({ batteryConfig }, 'battery'),
    [saveBoard],
  )

  const unlink = useCallback(async () => {
    await saveBoard({ link: null }, 'link')
  }, [saveBoard])

  return {
    name,
    battery,
    batterySummary,
    saving,
    saveName,
    saveBattery,
    unlink,
  }
}
