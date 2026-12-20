import { beforeEach, expect, mock, test } from 'bun:test'
import type { Board } from 'vescape-core'

const actualVescapeCore = await import('@/../modules/vescape-core/src/index')

let persistedBoards: Board[] = []

const getBoards = mock(async () => persistedBoards)
const getSettings = mock(async () => ({
  liveHistoryLimit: 5,
  autoConnect: true,
  autoRecording: false,
  selectedBoardId: null,
  lastGpsLatitude: null,
  lastGpsLongitude: null,
  movingSpeedThresholdKmh: 3,
  rideSplitGapMinutes: 30,
  mapStyleKey: 'onedark',
  satelliteOverlayEnabled: true,
  satelliteImageryOpacity: 0.2,
  satelliteMapImageryOpacity: 1,
  satelliteImagerySaturation: -0.35,
  hideTelemetryMapDetails: true,
  showHistoryMapMarkers: false,
  showPlacesOnMap: true,
  mapOrientationMode: 'northUp',
  historyMetricGradientsEnabled: true,
  historyMetricHotRanges: {},
}))
const setSelectedBoard = mock(() => {})
const upsertBoard = mock(async (board: Board) => {
  persistedBoards = [...persistedBoards.filter((b) => b.id !== board.id), board]
})
const deleteBoard = mock(async (id: string) => {
  persistedBoards = persistedBoards.filter((b) => b.id !== id)
})

const vescBleMock = {
  ...actualVescapeCore,
  getBoards,
  getSettings,
  setSelectedBoard,
  upsertBoard,
  deleteBoard,
}

mock.module('vescape-core', () => vescBleMock)
mock.module('../../modules/vescape-core/src/index', () => vescBleMock)

beforeEach(async () => {
  persistedBoards = []
  getBoards.mockClear()
  getSettings.mockClear()
  setSelectedBoard.mockClear()
  upsertBoard.mockClear()
  deleteBoard.mockClear()
  const { useBoardStore } = await import('@/modules/board/store/boardStore')
  useBoardStore.setState({
    boards: [],
    activeBoardId: null,
    hasLoaded: false,
    loadError: null,
  })
})

test('a failed board read remains visible until a successful retry', async () => {
  const { useBoardStore } = await import('@/modules/board/store/boardStore')
  const error = new Error('board storage unavailable')
  getBoards.mockRejectedValueOnce(error)

  await expect(useBoardStore.getState().load()).rejects.toBe(error)
  expect(useBoardStore.getState()).toMatchObject({
    hasLoaded: false,
    loadError: expect.stringContaining('Boards could not be read'),
  })

  await useBoardStore.getState().load()
  expect(useBoardStore.getState()).toMatchObject({ hasLoaded: true, loadError: null })
})

test('new boards default to Molicel P50B 20S2P preset battery config', async () => {
  const { DEFAULT_BATTERY_CONFIG, useBoardStore } = await import('@/modules/board/store/boardStore')

  const board = await useBoardStore.getState().addBoard({ name: 'ADV' })

  expect(board.batteryConfig).toEqual(DEFAULT_BATTERY_CONFIG)
  expect(upsertBoard).toHaveBeenCalledWith(
    expect.objectContaining({ batteryConfig: DEFAULT_BATTERY_CONFIG }),
    undefined,
  )
})

test('failed selected Board save preserves active Board', async () => {
  const { useBoardStore } = await import('@/modules/board/store/boardStore')
  useBoardStore.setState({ activeBoardId: 'board-1' })
  setSelectedBoard.mockImplementationOnce(() => {
    throw new Error('storage unavailable')
  })

  expect(() => useBoardStore.getState().setActiveBoard('board-2')).toThrow()
  expect(useBoardStore.getState().activeBoardId).toBe('board-1')
})

test('new boards start unlinked (no Board Link)', async () => {
  const { useBoardStore } = await import('@/modules/board/store/boardStore')

  const board = await useBoardStore.getState().addBoard({ name: 'ADV' })

  expect(board.link).toBeNull()
  expect(upsertBoard).toHaveBeenCalledWith(expect.objectContaining({ link: null }), undefined)
})

test('new boards persist their visual personalization', async () => {
  const { useBoardStore } = await import('@/modules/board/store/boardStore')
  const personalization = { railId: 'x7', railColorId: 'cyan' }

  const board = await useBoardStore.getState().addBoard({ name: 'ADV', personalization })

  expect(board.personalization).toEqual(personalization)
  expect(upsertBoard).toHaveBeenCalledWith(expect.objectContaining({ personalization }), undefined)
})

test('new boards can be created with a draft Board Link', async () => {
  const { useBoardStore } = await import('@/modules/board/store/boardStore')

  const board = await useBoardStore
    .getState()
    .addBoard({ name: 'ADV', link: { bleId: 'AA:BB', transport: 36 } })

  expect(board.link).toEqual({ bleId: 'AA:BB', transport: 36 })
  expect(upsertBoard).toHaveBeenCalledWith(
    expect.objectContaining({ link: { bleId: 'AA:BB', transport: 36 } }),
    undefined,
  )
})

test('new boards retain a preallocated id used during Board Link finalization', async () => {
  const { useBoardStore } = await import('@/modules/board/store/boardStore')

  const board = await useBoardStore.getState().addBoard({ id: 'probe-board', name: 'ADV' })

  expect(board.id).toBe('probe-board')
  expect(upsertBoard).toHaveBeenCalledWith(
    expect.objectContaining({ id: 'probe-board' }),
    undefined,
  )
})

test('new boards save their initial alerts with the Board', async () => {
  const { useBoardStore } = await import('@/modules/board/store/boardStore')
  const alerts = { presets: { speed: 'preset(safe)' }, rules: [] }

  await useBoardStore.getState().addBoard({ name: 'ADV', alerts })

  expect(upsertBoard).toHaveBeenCalledWith(expect.objectContaining({ name: 'ADV' }), alerts)
})

test('stored Board Link survives a store reload from native boards', async () => {
  const { useBoardStore } = await import('@/modules/board/store/boardStore')
  const board: Board = {
    id: 'board-1',
    name: 'ADV',
    description: null,
    createdAt: 1,
    deletedAt: null,
    batteryConfig: null,
    link: null,
  }

  useBoardStore.setState({ boards: [board], activeBoardId: board.id, hasLoaded: true })
  await useBoardStore.getState().updateBoard({ ...board, link: { bleId: 'AA:BB', transport: 12 } })
  useBoardStore.setState({ boards: [], activeBoardId: null, hasLoaded: false })
  await useBoardStore.getState().load()

  expect(useBoardStore.getState().boards[0]?.link).toEqual({ bleId: 'AA:BB', transport: 12 })
})

test('new boards can use manual battery config', async () => {
  const { useBoardStore } = await import('@/modules/board/store/boardStore')
  const batteryConfig = { mode: 'manual' as const, minVoltage: 60, maxVoltage: 84 }

  const board = await useBoardStore.getState().addBoard({ name: 'ADV', batteryConfig })

  expect(board.batteryConfig).toEqual(batteryConfig)
  expect(upsertBoard).toHaveBeenCalledWith(expect.objectContaining({ batteryConfig }), undefined)
})

test('updated battery config survives a store reload from native boards', async () => {
  const { useBoardStore } = await import('@/modules/board/store/boardStore')
  const board: Board = {
    id: 'board-1',
    name: 'ADV',
    description: null,
    createdAt: 1,
    deletedAt: null,
    batteryConfig: {
      mode: 'preset',
      cellPresetId: 'molicel:21700:p50b',
      seriesCount: 20,
      parallelCount: 2,
    },
    link: null,
  }
  const batteryConfig = { mode: 'manual' as const, minVoltage: 58, maxVoltage: 82 }

  useBoardStore.setState({ boards: [board], activeBoardId: board.id, hasLoaded: true })
  await useBoardStore.getState().updateBoard({ ...board, batteryConfig })
  useBoardStore.setState({ boards: [], activeBoardId: null, hasLoaded: false })
  await useBoardStore.getState().load()

  expect(useBoardStore.getState().boards[0]?.batteryConfig).toEqual(batteryConfig)
  expect(upsertBoard).toHaveBeenCalledWith(expect.objectContaining({ batteryConfig }))
})

test('board edits render the native-normalized Board instead of echoing stale input', async () => {
  const { useBoardStore } = await import('@/modules/board/store/boardStore')
  const board = await useBoardStore.getState().addBoard({ name: 'ADV' })
  upsertBoard.mockImplementationOnce(async (input) => {
    persistedBoards = [{ ...input, topSpeedKmh: 50 }]
  })
  await useBoardStore.getState().updateBoard({ ...board, name: 'Renamed', topSpeedKmh: -1 })
  expect(useBoardStore.getState().boards[0]).toMatchObject({ name: 'Renamed', topSpeedKmh: 50 })
})

test('removing the active Board moves the native selection to a remaining Board', async () => {
  const { useBoardStore } = await import('@/modules/board/store/boardStore')
  const first = await useBoardStore.getState().addBoard({ name: 'First' })
  const second = await useBoardStore.getState().addBoard({ name: 'Second' })
  useBoardStore.getState().setActiveBoard(first.id)
  setSelectedBoard.mockClear()

  await useBoardStore.getState().removeBoard(first.id)

  expect(setSelectedBoard).toHaveBeenCalledWith(second.id)
  expect(useBoardStore.getState().activeBoardId).toBe(second.id)
})

test('adding a board that native saved as deleted rejects and leaves the store unchanged', async () => {
  const { useBoardStore } = await import('@/modules/board/store/boardStore')
  upsertBoard.mockImplementationOnce(async () => {})

  await expect(useBoardStore.getState().addBoard({ id: 'draft', name: 'ADV' })).rejects.toThrow()

  expect(useBoardStore.getState().boards).toEqual([])
  expect(useBoardStore.getState().activeBoardId).toBeNull()
})
