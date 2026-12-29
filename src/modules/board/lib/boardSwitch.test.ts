import { expect, mock, test } from 'bun:test'

import { switchAndConnect, switchBoard } from '@/modules/board/lib/boardSwitch'

test('stops recording and disconnects before selecting another board', async () => {
  const events: string[] = []
  let finishDisconnect: (() => void) | undefined
  const disconnected = new Promise<void>((resolve) => {
    finishDisconnect = resolve
  })
  const stopTelemetryRecording = mock(() => events.push('stop recording'))
  const disconnect = mock(async () => {
    events.push('disconnect')
    await disconnected
  })
  const setActiveBoard = mock((id: string) => events.push(`select ${id}`))

  const switching = switchBoard('board-a', 'board-b', {
    stopTelemetryRecording,
    disconnect,
    setActiveBoard,
  })

  expect(events).toEqual(['stop recording', 'disconnect'])
  expect(setActiveBoard).not.toHaveBeenCalled()

  finishDisconnect?.()
  await switching

  expect(events).toEqual(['stop recording', 'disconnect', 'select board-b'])
})

test('does nothing when board is already active', async () => {
  const stopTelemetryRecording = mock(() => {})
  const disconnect = mock(async () => {})
  const setActiveBoard = mock(() => {})

  await switchBoard('board-a', 'board-a', { stopTelemetryRecording, disconnect, setActiveBoard })

  expect(stopTelemetryRecording).not.toHaveBeenCalled()
  expect(disconnect).not.toHaveBeenCalled()
  expect(setActiveBoard).not.toHaveBeenCalled()
})

test('a switch from the connect button selects and connects in one native call', async () => {
  const events: string[] = []
  await switchAndConnect('board-b', {
    adoptSelectedBoard: (id) => events.push(`show ${id}`),
    connect: async (id) => events.push(`connect ${id}`) > 0,
    activeBoardId: () => 'board-b',
    nativeSelectedBoardId: () => 'board-a',
  })
  expect(events).toEqual(['show board-b', 'connect board-b'])
})

test('a refused switch goes back to the Board native still has selected', async () => {
  const adoptSelectedBoard = mock((_id: string | null) => {})
  await switchAndConnect('board-b', {
    adoptSelectedBoard,
    connect: async () => false,
    activeBoardId: () => 'board-b',
    nativeSelectedBoardId: () => 'board-a',
  })
  expect(adoptSelectedBoard.mock.calls).toEqual([['board-b'], ['board-a']])
})

test('a late refusal keeps the Board chosen after the switch', async () => {
  let activeBoardId: string | null = 'board-a'
  let refuse: ((connected: boolean) => void) | undefined
  const switching = switchAndConnect('board-b', {
    adoptSelectedBoard: (id) => {
      activeBoardId = id
    },
    connect: () =>
      new Promise((resolve) => {
        refuse = resolve
      }),
    activeBoardId: () => activeBoardId,
    nativeSelectedBoardId: () => 'board-a',
  })
  expect(activeBoardId).toBe('board-b')

  activeBoardId = 'board-c'
  refuse?.(false)
  await switching

  expect(activeBoardId).toBe('board-c')
})
