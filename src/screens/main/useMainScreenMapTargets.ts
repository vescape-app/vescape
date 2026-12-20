import { useDeviceAccountReady } from '@/modules/profile/hooks/useDeviceAccountReady'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { MapPointPatch } from 'vescape-core'

import {
  reconcileSavedPlaceTarget,
  savedPlaceSelection,
  type MapSelection,
} from '@/modules/map/lib/mapSelection'
import { usePlaceStore, type Place } from '@/modules/map/store/placeStore'
import { getMapPointKindLabel } from '@/modules/map-points/constants/mapPoints'
import { reverseGeocodeMapCoordinate } from '@/modules/map/lib/search'
import type { OffscreenMapIndicatorState } from '@/screens/main/map/offscreenMapIndicators'
import type { MainMapHandle } from '@/screens/main/map/MainMap'
import type { useMainScreenController } from '@/screens/main/useMainScreenController'

export function useMainScreenMapTargets(
  controller: ReturnType<typeof useMainScreenController>,
  mapRef: React.RefObject<MainMapHandle | null>,
) {
  const accountReady = useDeviceAccountReady()
  const [offscreenMapIndicators, setOffscreenMapIndicators] = useState<
    OffscreenMapIndicatorState[]
  >([])
  const [selectedNavigationTarget, setSelectedNavigationTarget] = useState<MapSelection | null>(
    null,
  )
  const [longPressMapTarget, setLongPressMapTarget] = useState<MapSelection | null>(null)
  const [activeNavigationTarget, setActiveNavigationTarget] = useState<MapSelection | null>(null)
  const dismissMapSelector = controller.dismissMapSelector
  const mapInteractionHandlerRef = useRef<(selection?: MapSelection) => boolean | undefined>(
    () => {},
  )
  const handleMapInteraction = useCallback(() => {
    dismissMapSelector()
    mapInteractionHandlerRef.current()
  }, [dismissMapSelector])
  const {
    setDirectionPoint,
    clearSelectedMapPoints,
    removeMapPoint,
    clearDirectionPoint,
    updateMapPoint,
    setMapPointReaction,
    selectMapPoint,
    toggleMapPointSelection,
  } = controller
  const handleLongPressTarget = useCallback((target: { latitude: number; longitude: number }) => {
    setLongPressMapTarget({
      type: 'coordinate',
      id: `long-press-${target.longitude.toFixed(6)}-${target.latitude.toFixed(6)}`,
      latitude: target.latitude,
      longitude: target.longitude,
      title: 'Dropped pin',
      subtitle: null,
      loadingDetails: true,
    })
  }, [])
  const handleRawMapPress = useCallback((selection: MapSelection) => {
    return mapInteractionHandlerRef.current(selection) === true
  }, [])
  const handleMapPress = useCallback(
    (selection: MapSelection) => {
      handleMapInteraction()
      clearSelectedMapPoints()
      setSelectedNavigationTarget(selection)
    },
    [clearSelectedMapPoints, handleMapInteraction],
  )
  const handleSelectNavigationTarget = useCallback(
    (selection: MapSelection) => {
      if (selection.type === 'mapPoint') {
        selectMapPoint(selection.id)
      } else {
        clearSelectedMapPoints()
      }
      setSelectedNavigationTarget(selection)
    },
    [clearSelectedMapPoints, selectMapPoint],
  )
  const handleSelectPlace = useCallback(
    (place: Place) => {
      clearSelectedMapPoints()
      setSelectedNavigationTarget((current) =>
        current?.type === 'savedPlace' && current.placeId === place.id
          ? null
          : savedPlaceSelection(place),
      )
    },
    [clearSelectedMapPoints],
  )
  const handleToggleMapPointSelection = useCallback(
    (id: string) => {
      const selected = controller.selectedMapPointId !== id
      const point = controller.mapPoints.find((candidate) => candidate.id === id)
      toggleMapPointSelection(id)
      if (!selected || !point) {
        setSelectedNavigationTarget(null)
        return
      }
      setSelectedNavigationTarget({
        type: 'mapPoint',
        id: point.id,
        latitude: point.latitude,
        longitude: point.longitude,
        title: point.name?.trim() || getMapPointKindLabel(point.category),
        subtitle: point.description ?? null,
        point,
      })
    },
    [controller.mapPoints, controller.selectedMapPointId, toggleMapPointSelection],
  )
  const handleRemoveMapPoint = useCallback(
    (id: string) => {
      setSelectedNavigationTarget((current) =>
        current?.type === 'mapPoint' && current.id === id ? null : current,
      )
      setActiveNavigationTarget((current) =>
        current?.type === 'mapPoint' && current.point.id === id ? null : current,
      )
      void removeMapPoint(id)
    },
    [removeMapPoint],
  )
  const handleSetMapPointReaction = useCallback(
    (id: string, reaction: 'up' | 'down' | null) => {
      void setMapPointReaction(id, reaction).then((point) => {
        if (!point) return
        setSelectedNavigationTarget((current) =>
          current?.type === 'mapPoint' && current.id === id
            ? {
                ...current,
                point,
                title: point.name || getMapPointKindLabel(point.category),
                subtitle: point.description ?? null,
              }
            : current,
        )
      })
    },
    [setMapPointReaction],
  )
  const handleUpdateMapPoint = useCallback(
    async (id: string, patch: MapPointPatch) => {
      const point = await updateMapPoint(id, patch)
      if (!point) return null
      const nextSelection: MapSelection = {
        type: 'mapPoint',
        id: point.id,
        latitude: point.latitude,
        longitude: point.longitude,
        title: point.name || getMapPointKindLabel(point.category),
        subtitle: point.description ?? null,
        point,
      }
      setSelectedNavigationTarget((current) =>
        current?.type === 'mapPoint' && current.id === id ? nextSelection : current,
      )
      setActiveNavigationTarget((current) =>
        current?.type === 'mapPoint' && current.point.id === id
          ? {
              ...current,
              title: nextSelection.title,
              subtitle: nextSelection.subtitle,
              point,
            }
          : current,
      )
      return point
    },
    [updateMapPoint],
  )
  const places = usePlaceStore((s) => s.places)
  const placesLoaded = usePlaceStore((s) => s.loaded)
  const liveSelectedTarget = useMemo(
    () =>
      placesLoaded
        ? reconcileSavedPlaceTarget(selectedNavigationTarget, places)
        : selectedNavigationTarget,
    [places, placesLoaded, selectedNavigationTarget],
  )
  const liveActiveTarget = useMemo(
    () =>
      placesLoaded
        ? reconcileSavedPlaceTarget(activeNavigationTarget, places)
        : activeNavigationTarget,
    [places, placesLoaded, activeNavigationTarget],
  )
  useEffect(() => {
    if (liveActiveTarget?.type !== 'savedPlace' || !activeNavigationTarget) return
    if (
      liveActiveTarget.latitude === activeNavigationTarget.latitude &&
      liveActiveTarget.longitude === activeNavigationTarget.longitude
    ) {
      return
    }
    void setDirectionPoint(liveActiveTarget.latitude, liveActiveTarget.longitude)
  }, [activeNavigationTarget, liveActiveTarget, setDirectionPoint])
  const handleClearDirectionPoint = useCallback(() => {
    setActiveNavigationTarget(null)
    void clearDirectionPoint()
  }, [clearDirectionPoint])
  const handleDismissSelectedTarget = useCallback(() => {
    clearSelectedMapPoints()
    setSelectedNavigationTarget(null)
  }, [clearSelectedMapPoints])

  useEffect(() => {
    if (controller.mode !== 'telemetry') return
    const frame = requestAnimationFrame(() => {
      clearSelectedMapPoints()
      setSelectedNavigationTarget(null)
    })
    return () => cancelAnimationFrame(frame)
  }, [clearSelectedMapPoints, controller.mode])

  const handleOffscreenIndicatorPress = useCallback(
    (indicator: OffscreenMapIndicatorState) => {
      controller.dismissMapSelector()
      setSelectedNavigationTarget(null)
      if (indicator.type === 'gps') {
        mapRef.current?.recenterLive({ resetPadding: true })
        return
      }
      controller.handleMapFocus()
      mapRef.current?.focusCoordinate(indicator.coordinate.value)
    },
    [controller, mapRef],
  )
  const handleFocusCoordinate = useCallback(
    (coordinate: { latitude: number; longitude: number }) => {
      controller.dismissMapSelector()
      setSelectedNavigationTarget(null)
      controller.handleMapFocus()
      mapRef.current?.focusCoordinate([coordinate.longitude, coordinate.latitude])
    },
    [controller, mapRef],
  )
  const navigateToTarget = useCallback(
    async (target: MapSelection) => {
      await setDirectionPoint(target.latitude, target.longitude)
      setActiveNavigationTarget({
        ...target,
        id: `direction-${target.id}`,
        title: target.type === 'coordinate' ? 'Direction point' : target.title,
      })
      clearSelectedMapPoints()
      setSelectedNavigationTarget(null)
    },
    [clearSelectedMapPoints, setDirectionPoint],
  )
  const handleNavigateSelectedTarget = useCallback(async () => {
    if (!liveSelectedTarget) return
    await navigateToTarget(liveSelectedTarget)
  }, [navigateToTarget, liveSelectedTarget])
  const handleNavigateTarget = useCallback(
    async (target: MapSelection) => {
      await navigateToTarget(target)
    },
    [navigateToTarget],
  )

  useEffect(() => {
    if (!selectedNavigationTarget?.loadingDetails) return
    if (!accountReady) {
      setSelectedNavigationTarget((current) =>
        current ? { ...current, loadingDetails: false } : current,
      )
      return
    }
    const abortController = new AbortController()
    const { id, latitude, longitude, type } = selectedNavigationTarget
    void reverseGeocodeMapCoordinate(latitude, longitude, { signal: abortController.signal })
      .then((details) => {
        if (!details) {
          setSelectedNavigationTarget((current) =>
            current?.id === id && current.type === type
              ? { ...current, loadingDetails: false }
              : current,
          )
          return
        }
        setSelectedNavigationTarget((current) =>
          current?.id === id && current.type === type
            ? {
                ...current,
                title: current.type === 'coordinate' ? details.title : current.title,
                subtitle: current.subtitle ?? details.subtitle,
                loadingDetails: false,
              }
            : current,
        )
      })
      .catch(() => {
        if (abortController.signal.aborted) return
        setSelectedNavigationTarget((current) =>
          current?.id === id && current.type === type
            ? { ...current, loadingDetails: false }
            : current,
        )
      })
    return () => abortController.abort()
  }, [selectedNavigationTarget, accountReady])

  useEffect(() => {
    if (!activeNavigationTarget?.loadingDetails) return
    const abortController = new AbortController()
    const { id, latitude, longitude, type } = activeNavigationTarget
    void reverseGeocodeMapCoordinate(latitude, longitude, { signal: abortController.signal })
      .then((details) => {
        setActiveNavigationTarget((current) =>
          current?.id === id && current.type === type
            ? {
                ...current,
                subtitle: current.subtitle ?? details?.subtitle ?? null,
                loadingDetails: false,
              }
            : current,
        )
      })
      .catch(() => {
        if (abortController.signal.aborted) return
        setActiveNavigationTarget((current) =>
          current?.id === id && current.type === type
            ? { ...current, loadingDetails: false }
            : current,
        )
      })
    return () => abortController.abort()
  }, [activeNavigationTarget])

  return {
    offscreenMapIndicators,
    setOffscreenMapIndicators,
    selectedNavigationTarget: liveSelectedTarget,
    activeNavigationTarget: liveActiveTarget,
    longPressMapTarget,
    setLongPressMapTarget,
    mapInteractionHandlerRef,
    handleMapInteraction,
    handleLongPressTarget,
    handleRawMapPress,
    handleMapPress,
    handleSelectNavigationTarget,
    handleToggleMapPointSelection,
    handleSelectPlace,
    handleRemoveMapPoint,
    handleSetMapPointReaction,
    handleUpdateMapPoint,
    handleClearDirectionPoint,
    handleDismissSelectedTarget,
    handleOffscreenIndicatorPress,
    handleFocusCoordinate,
    handleNavigateSelectedTarget,
    handleNavigateTarget,
  }
}
