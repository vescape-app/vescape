import { useMemo, useState } from 'react'
import {
  addRideExportProgressListener,
  countRideHistory,
  exportRides,
  type Favorite,
  type RideExportProgressEvent,
} from 'vescape-core'

import { errorMessage } from '@/helpers/error'
import { useAsyncAction } from '@/hooks/useAsyncAction'
import { useAsyncRead } from '@/hooks/useAsyncRead'
import { toRideHistoryFilter, type RideFilterSelection } from '@/modules/history/lib/rideFilter'
import {
  isRideSelected,
  selectedRideCount,
  toRideSelection,
} from '@/modules/history/lib/rideSelect'
import type { HistorySession } from '@/modules/history/lib/sessions'
import { shareExportFile } from '@/modules/history/lib/shareRideExport'
import { useFavoriteStore } from '@/modules/history/store/favoriteStore'
import { useHistoryStore } from '@/modules/history/store/historyStore'
import { useRideSelectStore } from '@/modules/history/store/rideSelectStore'

interface RideSelectModeOptions {
  favoriteMode: boolean
  sessions: HistorySession[]
  favoritesBySessionId: ReadonlyMap<string, Favorite>
  filterSelection: RideFilterSelection
  noun: { one: string; other: string }
}

export function useRideSelectMode({
  favoriteMode,
  sessions,
  favoritesBySessionId,
  filterSelection,
  noun,
}: RideSelectModeOptions) {
  const active = useRideSelectStore((state) => state.active)
  const select = useRideSelectStore((state) => state.select)
  const format = useRideSelectStore((state) => state.format)
  const rideFilter = useMemo(() => toRideHistoryFilter(filterSelection), [filterSelection])
  const { value: matchingTotal } = useAsyncRead(
    async () => (!active ? 0 : favoriteMode ? sessions.length : countRideHistory(rideFilter)),
    0,
    `${active}:${favoriteMode}:${favoriteMode ? sessions.length : JSON.stringify(rideFilter)}`,
  )
  const selectedCount = selectedRideCount(select, matchingTotal)
  const [exportProgress, setExportProgress] = useState<RideExportProgressEvent | null>(null)
  const { run, pendingKeys, error } = useAsyncAction<'export' | 'delete'>()
  const rideSelection = () =>
    toRideSelection(select, sessions, favoriteMode ? favoritesBySessionId : null, rideFilter)

  const exportSelection = async () => {
    setExportProgress({ done: 0, total: selectedCount })
    const subscription = addRideExportProgressListener(setExportProgress)
    try {
      const file = await exportRides(rideSelection(), format)
      if (file) {
        useRideSelectStore.getState().exit()
        await shareExportFile(file, `Export ${noun.other}`)
      }
    } finally {
      subscription.remove()
      setExportProgress(null)
    }
  }

  const deleteSelection = async () => {
    if (favoriteMode) {
      for (const session of sessions) {
        const favorite = favoritesBySessionId.get(session.id)
        if (favorite && isRideSelected(select, session.id)) {
          await useFavoriteStore.getState().remove(favorite.id)
        }
      }
    } else await useHistoryStore.getState().removeRides(rideSelection())
    useRideSelectStore.getState().exit()
  }

  const runExport = () =>
    run(exportSelection, (cause) => errorMessage(cause, `Could not export ${noun.other}`), 'export')
  const runDelete = () =>
    run(deleteSelection, (cause) => errorMessage(cause, `Could not delete ${noun.other}`), 'delete')

  return {
    active,
    select,
    format,
    matchingTotal,
    selectedCount,
    exportProgress,
    deleting: pendingKeys.includes('delete'),
    error,
    runExport,
    runDelete,
  }
}
