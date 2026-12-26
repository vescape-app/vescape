import { useCallback, useEffect, useMemo } from 'react'
import { useSharedValue, type SharedValue } from 'react-native-reanimated'
import { useShallow } from 'zustand/react/shallow'

import { getHistoryPreviewRoute } from '@/modules/history/lib/previewRoute'
import { useFavoriteStore } from '@/modules/history/store/favoriteStore'
import { useHistoryStore } from '@/modules/history/store/historyStore'
import { useLocationStore } from '@/modules/location/store/locationStore'
import type { MapSelection } from '@/modules/map/lib/mapSelection'
import { useMapStore } from '@/modules/map/store/mapStore'
import { useMapPointStore } from '@/modules/map-points/store/mapPointStore'
import { useSettingsStore } from '@/modules/settings/store/settingsStore'
import { openHistoryMedia } from '@/screens/main/history/historySession'
import { enterMapMode, type MapRef } from '@/screens/main/mainMode'
import { useMainScreenStore } from '@/screens/main/mainScreenStore'
import {
  MainMap,
  type MainMapHistoryProps,
  type MainMapPointsProps,
} from '@/screens/main/map/MainMap'
import { aimAddMenu, openAddMenuAt } from '@/screens/main/map/mapPanel'
import {
  selectMapTarget,
  toggleMapPointTarget,
  togglePlaceTarget,
} from '@/screens/main/map/mapTargets'
import {
  useActiveNavigationTarget,
  useMapTargetSync,
  useSelectedMapTarget,
} from '@/screens/main/map/useMapTargets'

const { dismissTransientPanel, setOffscreenMapIndicators, setPerspectiveEnabled } =
  useMainScreenStore.getState()

function useMapHistory(): MainMapHistoryProps {
  const view = useMainScreenStore(
    useShallow((s) => ({
      active: s.mode === 'history',
      mediaAssets: s.historyMediaAssets,
      activeMapMetric: s.activeHistoryMapMetric,
    })),
  )
  const ride = useHistoryStore(
    useShallow((s) => ({
      selectionKey: s.selectedSession?.id ?? null,
      gpsSamples: s.sessionGpsSamples,
      telemetrySamples: s.sessionSamples,
      markers: s.sessionMarkers,
    })),
  )
  const loadingRide = useHistoryStore((s) => (s.loadingSession ? s.selectedSession : null))
  const loading = useHistoryStore((s) => s.loadingSession)
  const favorites = useFavoriteStore((s) => s.favorites)
  const showFavorites = useMainScreenStore((s) => s.historyTab === 'history')
  const { gpsSamples } = ride

  const preview = useMemo(() => {
    const latitude = loadingRide?.centerLatitude ?? gpsSamples[0]?.latitude
    const longitude = loadingRide?.centerLongitude ?? gpsSamples[0]?.longitude
    if (!loadingRide || latitude == null || longitude == null) return null
    const { id, minLatitude, maxLatitude, minLongitude, maxLongitude } = loadingRide
    return { key: id, latitude, longitude, minLatitude, maxLatitude, minLongitude, maxLongitude }
  }, [gpsSamples, loadingRide])
  const previewRoute = useMemo(
    () => (loading ? getHistoryPreviewRoute(gpsSamples) : []),
    [gpsSamples, loading],
  )
  const favoriteRanges = useMemo(
    () => (showFavorites ? favorites.map(({ startMs, endMs }) => ({ startMs, endMs })) : []),
    [favorites, showFavorites],
  )

  return useMemo(
    () => ({
      ...view,
      ...ride,
      preview,
      previewRoute,
      favoriteRanges,
      onOpenMedia: openHistoryMedia,
    }),
    [favoriteRanges, preview, previewRoute, ride, view],
  )
}

function useMapPoints(mapRef: MapRef): MainMapPointsProps {
  const points = useMapPointStore(
    useShallow((s) => ({
      points: s.mapPoints,
      selectedId: s.selectedMapPointId,
      hiddenCategories: s.hiddenMapPointCategories,
      onCameraSettled: s.refreshNearby,
    })),
  )
  return useMemo(
    () => ({
      ...points,
      onToggleSelection: (id) => toggleMapPointTarget(id, mapRef),
      onSelectPlace: (place) => togglePlaceTarget(place, mapRef),
    }),
    [mapRef, points],
  )
}

function useSelectorHeading(selectorHeading: SharedValue<number>) {
  const cameraHeading = useSharedValue(0)
  const live = useMainScreenStore((s) => s.mode === 'telemetry')
  const phoneHeading = useSettingsStore((s) => s.mapOrientationMode === 'phoneHeading')
  const followsPhone = live && phoneHeading

  useEffect(() => {
    if (!followsPhone) selectorHeading.set(cameraHeading.value)
  }, [cameraHeading, followsPhone, selectorHeading])

  const onHeadingChange = useCallback(
    (heading: number) => {
      cameraHeading.set(heading)
      if (!followsPhone) selectorHeading.set(heading)
    },
    [cameraHeading, followsPhone, selectorHeading],
  )
  const onPhoneHeadingChange = useCallback(
    (heading: number | null) => {
      if (heading != null && followsPhone) selectorHeading.set(heading)
    },
    [followsPhone, selectorHeading],
  )
  return { onHeadingChange, onPhoneHeadingChange }
}

export function MainMapContainer({
  mapRef,
  selectorHeading,
}: {
  mapRef: MapRef
  selectorHeading: SharedValue<number>
}) {
  const mode = useMainScreenStore((s) => s.mode)
  const liveLocations = useLocationStore((s) => s.liveLocationHistory)
  const latestApproximateLocation = useLocationStore((s) => s.latestApproximateLocation)
  const mapOrientationMode = useSettingsStore((s) => s.mapOrientationMode)
  const perspectiveEnabled = useMainScreenStore((s) => s.perspectiveEnabled)
  const directionPoint = useMapStore((s) => s.directionPoint)
  const style = useSettingsStore(
    useShallow((s) => ({
      mapStyleKey: s.mapStyleKey,
      satelliteOverlayEnabled: s.satelliteOverlayEnabled,
      satelliteImageryOpacity: s.satelliteImageryOpacity,
      satelliteMapImageryOpacity: s.satelliteMapImageryOpacity,
      satelliteImagerySaturation: s.satelliteImagerySaturation,
      hideTelemetryMapDetails: s.hideTelemetryMapDetails,
    })),
  )
  const history = useMapHistory()
  const mapPoints = useMapPoints(mapRef)
  const heading = useSelectorHeading(selectorHeading)
  const activeNavigationTarget = useActiveNavigationTarget()
  const selectedNavigationTarget = useSelectedMapTarget()
  useMapTargetSync()

  const handleRawMapPress = useCallback(
    (target: MapSelection) => aimAddMenu(target, mapRef),
    [mapRef],
  )
  const handleLongPress = useCallback(
    (target: { latitude: number; longitude: number }) => {
      requestAnimationFrame(() => {
        if (useMainScreenStore.getState().mode === 'map') openAddMenuAt(target, mapRef)
      })
    },
    [mapRef],
  )
  const handleMapPress = useCallback(
    (target: MapSelection) => selectMapTarget(target, mapRef),
    [mapRef],
  )
  const handleEnterMapMode = useCallback(() => enterMapMode(mapRef), [mapRef])

  return (
    <MainMap
      ref={mapRef}
      mode={mode}
      liveLocations={liveLocations}
      latestApproximateLocation={latestApproximateLocation}
      history={history}
      style={style}
      mapPoints={mapPoints}
      mapOrientationMode={mapOrientationMode}
      rotationLocked={mapOrientationMode === 'northUp'}
      perspectiveEnabled={perspectiveEnabled}
      onPerspectiveChange={setPerspectiveEnabled}
      {...heading}
      onLongPressTarget={handleLongPress}
      onMapInteraction={dismissTransientPanel}
      onRawMapPress={handleRawMapPress}
      onMapPress={handleMapPress}
      onEnterMapMode={handleEnterMapMode}
      onOffscreenMapIndicatorsChange={setOffscreenMapIndicators}
      directionPoint={directionPoint}
      activeNavigationTarget={activeNavigationTarget}
      selectedNavigationTarget={selectedNavigationTarget}
      weatherActive={mode === 'weather'}
      legalLimitsActive={mode === 'legalLimits'}
    />
  )
}
