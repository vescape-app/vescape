import { afterAll, beforeEach, expect, mock, test } from 'bun:test'

import { useHistoryStore, type HistorySession } from '@/modules/history/store/historyStore'
import { openFavoriteRide, openRide } from '@/screens/main/history/historySession'
import { useMainScreenStore } from '@/screens/main/mainScreenStore'

const { selectSession: realSelectSession } = useHistoryStore.getState()
const selectSession = mock(async (_session: HistorySession | null) => {})

beforeEach(() => {
  useMainScreenStore.getState().reset()
  selectSession.mockClear()
  useHistoryStore.setState({ selectSession })
})

afterAll(() => useHistoryStore.setState({ selectSession: realSelectSession }))

test('opening a ride leaves the open Favorite and shows the clicked ride', () => {
  const session = { id: 'ride-1' } as HistorySession
  openFavoriteRide('favorite-1', { id: 'favorite:favorite-1' } as HistorySession)
  useMainScreenStore.getState().setHistorySheetVisible(true)

  openRide(session, 'topSpeed')

  expect(useMainScreenStore.getState()).toMatchObject({
    mode: 'history',
    historyTab: 'history',
    openFavoriteId: null,
    historySheetVisible: false,
  })
  expect(selectSession).toHaveBeenLastCalledWith(session, 'topSpeed')
})

test('opening a Favorite keeps its id and route session as one target', () => {
  const session = { id: 'favorite:favorite-2' } as HistorySession

  openFavoriteRide('favorite-2', session)

  expect(useMainScreenStore.getState()).toMatchObject({
    mode: 'history',
    historyTab: 'favorites',
    openFavoriteId: 'favorite-2',
  })
  expect(selectSession).toHaveBeenLastCalledWith(session)
})
