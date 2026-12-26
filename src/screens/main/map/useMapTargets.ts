import { useEffect, useMemo } from 'react'

import { reconcileSavedPlaceTarget, type MapSelection } from '@/modules/map/lib/mapSelection'
import { reverseGeocodeMapCoordinate } from '@/modules/map/lib/search'
import { useMapStore } from '@/modules/map/store/mapStore'
import { usePlaceStore } from '@/modules/map/store/placeStore'
import { useMapPointStore } from '@/modules/map-points/store/mapPointStore'
import { useDeviceAccountReady } from '@/modules/profile/hooks/useDeviceAccountReady'
import { selectTargetPanel, useMainScreenStore } from '@/screens/main/mainScreenStore'
import {
  clearMapTarget,
  updateActiveTarget,
  updateSelectedTarget,
} from '@/screens/main/map/mapTargets'

function useCurrentPlaceTarget(target: MapSelection | null) {
  const places = usePlaceStore((s) => s.places)
  const loaded = usePlaceStore((s) => s.loaded)
  return useMemo(
    () => (loaded ? reconcileSavedPlaceTarget(target, places) : target),
    [loaded, places, target],
  )
}

export function useSelectedMapTarget() {
  return useCurrentPlaceTarget(useMainScreenStore((s) => selectTargetPanel(s)?.target ?? null))
}

export function useActiveNavigationTarget() {
  const target = useCurrentPlaceTarget(useMainScreenStore((s) => s.activeNavigationTarget))
  const directionPoint = useMapStore((s) => s.directionPoint)
  return useMemo<MapSelection | null>(
    () =>
      target ??
      (directionPoint && {
        type: 'coordinate',
        id: `direction-${directionPoint.latitude}-${directionPoint.longitude}`,
        latitude: directionPoint.latitude,
        longitude: directionPoint.longitude,
        title: 'Direction point',
        subtitle: null,
      }),
    [directionPoint, target],
  )
}

function useTargetDetails(
  target: MapSelection | null,
  update: typeof updateSelectedTarget,
  { keepTitle }: { keepTitle: boolean },
) {
  const accountReady = useDeviceAccountReady()
  useEffect(() => {
    if (!target?.loadingDetails) return
    const { id, latitude, longitude, type } = target
    const settle = (details: { title: string; subtitle: string | null } | null) =>
      update((current) =>
        current.id === id && current.type === type
          ? {
              ...current,
              title: (!keepTitle && type === 'coordinate' && details?.title) || current.title,
              subtitle: current.subtitle ?? details?.subtitle ?? null,
              loadingDetails: false,
            }
          : current,
      )
    if (!accountReady) {
      settle(null)
      return
    }
    const abortController = new AbortController()
    void reverseGeocodeMapCoordinate(latitude, longitude, { signal: abortController.signal })
      .then(settle)
      .catch(() => {
        if (!abortController.signal.aborted) settle(null)
      })
    return () => abortController.abort()
  }, [accountReady, keepTitle, target, update])
}

export function useMapTargetSync() {
  const mode = useMainScreenStore((s) => s.mode)
  const selected = useMainScreenStore((s) => selectTargetPanel(s)?.target ?? null)
  const currentSelected = useCurrentPlaceTarget(selected)
  const active = useMainScreenStore((s) => s.activeNavigationTarget)
  const currentActive = useCurrentPlaceTarget(active)

  useTargetDetails(selected, updateSelectedTarget, { keepTitle: false })
  useTargetDetails(active, updateActiveTarget, { keepTitle: true })

  useEffect(() => {
    if (mode === 'telemetry') useMapPointStore.getState().clearSelectedMapPoints()
  }, [mode])

  useEffect(() => {
    if (selected && !currentSelected) clearMapTarget()
  }, [currentSelected, selected])

  useEffect(() => {
    if (!active || currentActive?.type !== 'savedPlace') return
    if (
      currentActive.latitude === active.latitude &&
      currentActive.longitude === active.longitude
    ) {
      return
    }
    void useMapStore.getState().setDirectionPoint(currentActive.latitude, currentActive.longitude)
  }, [active, currentActive])
}
