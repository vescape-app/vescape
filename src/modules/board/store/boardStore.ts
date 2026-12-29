import { dequal } from 'dequal'
import { create } from 'zustand'
import {
  clearIgnoredBoardConfigChangeFields,
  deleteBoard as nativeDeleteBoard,
  getBoards,
  getSettings,
  setBoardConfigChangeFieldIgnored,
  setSelectedBoard as nativeSetSelectedBoard,
  type BatteryConfig,
  type Board,
  type BoardLink,
  type InitialBoardAlerts,
  upsertBoard,
} from 'vescape-core'

import { DEFAULT_BATTERY_CONFIG } from '@/modules/battery/lib'
import { generateId } from '@/helpers/id'

export type { Board } from 'vescape-core'
export { DEFAULT_BATTERY_CONFIG } from '@/modules/battery/lib'

interface BoardState {
  boards: Board[]
  activeBoardId: string | null
  hasLoaded: boolean
  loadError: string | null
}

interface BoardActions {
  load: () => Promise<void>
  addBoard: (data: {
    id?: string
    name: string
    description?: string
    personalization?: Board['personalization']
    link?: BoardLink | null
    batteryConfig?: BatteryConfig | null
    topSpeedKmh?: number
    alertPresetsOnboarded?: boolean
    alerts?: InitialBoardAlerts
  }) => Promise<Board>
  updateBoard: (board: Board) => Promise<void>
  setWarningDismissed: (boardId: string, kind: string, dismissed: boolean) => Promise<void>
  dismissAllWarnings: (boardId: string, kinds: string[]) => Promise<void>
  setConfigChangeFieldIgnored: (boardId: string, fieldId: string, ignored: boolean) => Promise<void>
  clearIgnoredConfigChangeFields: (boardId: string) => Promise<void>
  removeBoard: (id: string) => Promise<void>
  setActiveBoard: (id: string | null) => void
  adoptSelectedBoard: (id: string | null) => void
}

export const useBoardStore = create<BoardState & BoardActions>((set, get) => ({
  boards: [],
  activeBoardId: null,
  hasLoaded: false,
  loadError: null,

  async load() {
    try {
      const boards = await getBoards()
      const settings = await getSettings()
      const { activeBoardId, hasLoaded, loadError, boards: prevBoards } = get()
      const activeBoardExists = boards.some((b) => b.id === activeBoardId)
      const selectedBoardExists = boards.some((b) => b.id === settings.selectedBoardId)
      const nextActiveBoardId =
        hasLoaded && activeBoardExists
          ? activeBoardId
          : selectedBoardExists
            ? settings.selectedBoardId
            : (boards[0]?.id ?? null)

      const mergedBoards = mergeBoards(prevBoards, boards)
      const patch: Partial<BoardState> = {}
      if (mergedBoards !== prevBoards) patch.boards = mergedBoards
      if (nextActiveBoardId !== activeBoardId) patch.activeBoardId = nextActiveBoardId
      if (!hasLoaded) patch.hasLoaded = true
      if (loadError) patch.loadError = null
      if (nextActiveBoardId !== settings.selectedBoardId) {
        nativeSetSelectedBoard(nextActiveBoardId)
      }
      if (Object.keys(patch).length > 0) set(patch)
    } catch (error) {
      set({ loadError: 'Boards could not be read. Restart Vescape if the problem persists.' })
      throw error
    }
  },

  async addBoard({
    id,
    name,
    description,
    personalization,
    link,
    batteryConfig,
    topSpeedKmh,
    alertPresetsOnboarded,
    alerts,
  }) {
    const board: Board = {
      id: id ?? generateId(),
      name,
      description: description ?? null,
      personalization,
      createdAt: Date.now(),
      deletedAt: null,
      batteryConfig: batteryConfig ?? DEFAULT_BATTERY_CONFIG,
      topSpeedKmh,
      alertPresetsOnboarded: alertPresetsOnboarded ?? false,
      legalMode: { enabled: false },
      link: link ?? null,
    }
    await upsertBoard(board, alerts)
    const boards = await getBoards()
    const saved = boards.find((b) => b.id === board.id)
    if (!saved) throw new Error('The board could not be saved. Please try again.')
    set((state) => ({
      boards: mergeBoards(state.boards, boards),
      activeBoardId: state.activeBoardId ?? saved.id,
    }))
    return saved
  },

  async updateBoard(board) {
    await upsertBoard(board)
    const boards = await getBoards()
    set((state) => ({ boards: mergeBoards(state.boards, boards) }))
  },

  async setWarningDismissed(boardId, kind, dismissed) {
    const board = get().boards.find((b) => b.id === boardId)
    if (!board) return
    const current = board.dismissedWarnings ?? []
    if (dismissed === current.includes(kind)) return
    const dismissedWarnings = dismissed ? [...current, kind] : current.filter((k) => k !== kind)
    await get().updateBoard({ ...board, dismissedWarnings })
  },

  async dismissAllWarnings(boardId, kinds) {
    const board = get().boards.find((b) => b.id === boardId)
    if (!board) return
    const dismissedWarnings = [...new Set([...(board.dismissedWarnings ?? []), ...kinds])]
    if (dismissedWarnings.length === (board.dismissedWarnings ?? []).length) return
    await get().updateBoard({ ...board, dismissedWarnings })
  },

  async setConfigChangeFieldIgnored(boardId, fieldId, ignored) {
    await setBoardConfigChangeFieldIgnored(boardId, fieldId, ignored)
    const boards = await getBoards()
    set((state) => ({ boards: mergeBoards(state.boards, boards) }))
  },

  async clearIgnoredConfigChangeFields(boardId) {
    await clearIgnoredBoardConfigChangeFields(boardId)
    const boards = await getBoards()
    set((state) => ({ boards: mergeBoards(state.boards, boards) }))
  },

  async removeBoard(id) {
    await nativeDeleteBoard(id)
    const remaining = get().boards.filter((b) => b.id !== id)
    set({ boards: remaining })
    if (get().activeBoardId === id) get().setActiveBoard(remaining[0]?.id ?? null)
  },

  setActiveBoard(id) {
    nativeSetSelectedBoard(id)
    set({ activeBoardId: id })
  },

  adoptSelectedBoard(id) {
    set({ activeBoardId: id })
  },
}))

function mergeBoards(prev: Board[], next: Board[]): Board[] {
  const merged = next.map((n) => {
    const old = prev.find((p) => p.id === n.id)
    return old && dequal(old, n) ? old : n
  })
  const unchanged = merged.length === prev.length && merged.every((b, i) => b === prev[i])
  return unchanged ? prev : merged
}
