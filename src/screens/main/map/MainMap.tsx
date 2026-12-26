import { forwardRef, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSharedValue } from 'react-native-reanimated'
import { View } from 'react-native'
import { useIsFocused } from 'expo-router'
import {
  setWatchRouteSpanM,
  type LocationEvent,
  type MapPoint,
  type MapPointCategory,
} from 'vescape-core'

import type { DirectionPoint } from '@/modules/map/store/mapStore'
import type { Place } from '@/modules/map/store/placeStore'

import { getGpsPositionFreshness } from '@/helpers/liveGpsPresentation'
import { captureMode } from '@/config/env'
import { fixtureLowGraphics } from '@/config/fixtureSession'
import {
  MAP_DEFAULTS,
  type MapOrientationMode,
  type MapStyleKey,
} from '@/modules/map/constants/mapStyles'
import type { MediaHistoryAsset } from '@/modules/history/lib/mediaHistory'
import type { MapSelection } from '@/modules/map/lib/mapSelection'
import type { HistoryMetricKey } from '@/modules/history/lib/metricColorScale'
import { getGpsPuckBearing } from '@/modules/map/lib/gpsPuckHeading'
import type {
  HistoryGpsSample,
  HistoryMarker,
  TelemetrySample,
} from '@/modules/history/store/historyStore'
import { useSettingsStore } from '@/modules/settings/store/settingsStore'
import { useRenderRateWarning } from '@/hooks/useRenderRateWarning'

import type { MainViewState } from '@/screens/main/mainViewState'
import { type HistoryPreviewTarget, useCameraControls } from '@/screens/main/map/useCameraControls'
import type { PhoneHeadingStatus } from '@/modules/map/lib/phoneHeading'
import type { OffscreenMapIndicatorState } from '@/screens/main/map/offscreenMapIndicators'
import { MapUnavailable } from '@/screens/main/map/MainMapOverlays'
import { MainMapScene } from '@/screens/main/map/MainMapScene'
import { useLiveMapModel } from '@/screens/main/map/useLiveMapModel'
import { useMainScreenStore } from '@/screens/main/mainScreenStore'
import { useChartZoomRoute } from '@/screens/main/map/useChartZoomRoute'
import { useMainMapCameraEvents } from '@/screens/main/map/useMainMapCameraEvents'
import { useMainMapFocusActions } from '@/screens/main/map/useMainMapFocusActions'
import { useMapOverlaySelection } from '@/screens/main/map/useMapOverlaySelection'
import { useMapPressHandlers } from '@/screens/main/map/useMapPressHandlers'
import { useMapRevealAnimation } from '@/screens/main/map/useMapRevealAnimation'
import { useMainMapLifecycle } from '@/screens/main/map/useMainMapLifecycle'
import { useMapViewport } from '@/screens/main/map/useMapViewport'
import { useNavigationDiagnosticsSync } from '@/screens/main/map/useNavigationDiagnosticsSync'
import { useNavigationPathFraming } from '@/screens/main/map/useNavigationPathFraming'
import { useOffscreenMapIndicators } from '@/screens/main/map/useOffscreenMapIndicators'
import { useResolvedMapStyle } from '@/screens/main/map/useResolvedMapStyle'
import { watchRouteSpanMeters } from '@/modules/map/lib/nearbyRadius'
import { useMapServicesStore } from '@/modules/map/store/mapServicesStore'
import { usePhoneHeading } from '@/modules/map/hooks/usePhoneHeading'
import { usePuckBearing } from '@/screens/main/map/usePuckBearing'
import type { MapPose } from '@/modules/map/components/GpsPuck'

export interface MainMapHandle {
  recenterLive: (options?: { resetPadding?: boolean; animationDuration?: number }) => void
  previewHistorySession: (preview: HistoryPreviewTarget) => void
  beginPreviewPan: () => void
  previewPanBy: (deltaX: number, deltaY: number, revealProgress: number) => void
  endPreviewPan: () => void
  beginPreviewZoom: () => void
  previewZoomBy: (scale: number) => void
  endPreviewZoom: () => void
  restorePreviewPan: () => void
  resetRotation: () => void
  togglePerspective: () => void
  setPadding: (bottom: number) => void
  zoomBy: (delta: number) => void
  focusCoordinate: (coordinate: [number, number]) => void
  centerCoordinatePreservingCamera: (coordinate: [number, number]) => void
  focusWeather: () => void
  focusLegalLimits: () => void
  getViewfinderCoordinate: () => Promise<{ latitude: number; longitude: number }>
}

export interface MainMapHistoryProps {
  active: boolean
  selectionKey: string | null
  preview: ({ key: string } & HistoryPreviewTarget) | null
  previewRoute: [number, number][]
  gpsSamples: HistoryGpsSample[]
  telemetrySamples: TelemetrySample[]
  markers: HistoryMarker[]
  mediaAssets: MediaHistoryAsset[]
  favoriteRanges: { startMs: number; endMs: number }[]
  onOpenMedia: (asset: MediaHistoryAsset) => void
  activeMapMetric: HistoryMetricKey
}

export interface MainMapStyleProps {
  mapStyleKey: MapStyleKey
  satelliteOverlayEnabled: boolean
  satelliteImageryOpacity: number
  satelliteMapImageryOpacity: number
  satelliteImagerySaturation: number
  hideTelemetryMapDetails: boolean
}

export interface MainMapPointsProps {
  points: MapPoint[]
  selectedId: string | null
  hiddenCategories: MapPointCategory[]
  onToggleSelection: (id: string) => void
  onSelectPlace: (place: Place) => void
  onCameraSettled: (latitude: number, longitude: number, zoom: number) => void
}

interface MainMapProps {
  mode: MainViewState
  liveLocations: LocationEvent[]
  latestApproximateLocation: LocationEvent | null
  history: MainMapHistoryProps
  style: MainMapStyleProps
  mapPoints: MainMapPointsProps
  mapOrientationMode: MapOrientationMode
  rotationLocked: boolean
  perspectiveEnabled: boolean
  onPerspectiveChange: (enabled: boolean) => void
  onHeadingChange: (heading: number) => void
  onPhoneHeadingChange: (heading: number | null) => void
  onLongPressTarget: (target: { latitude: number; longitude: number }) => void
  onMapInteraction: () => void
  onRawMapPress: (selection: MapSelection) => boolean | undefined
  onMapPress: (selection: MapSelection) => void
  onEnterMapMode: () => void
  onOffscreenMapIndicatorsChange: (indicators: OffscreenMapIndicatorState[]) => void
  directionPoint: DirectionPoint | null
  activeNavigationTarget: MapSelection | null
  selectedNavigationTarget: MapSelection | null
  weatherActive: boolean
  legalLimitsActive: boolean
}

export const MainMap = memo(
  forwardRef<MainMapHandle, MainMapProps>(function MainMap(
    {
      mode,
      liveLocations,
      latestApproximateLocation,
      history,
      style: styleProps,
      mapPoints: mapPointProps,
      mapOrientationMode,
      rotationLocked,
      perspectiveEnabled,
      onPerspectiveChange,
      onHeadingChange,
      onPhoneHeadingChange,
      onLongPressTarget,
      onMapInteraction,
      onRawMapPress,
      onMapPress,
      onEnterMapMode,
      onOffscreenMapIndicatorsChange,
      directionPoint,
      activeNavigationTarget,
      selectedNavigationTarget,
      weatherActive,
      legalLimitsActive,
    },
    ref,
  ) {
    const historyActive = history.active
    const historyPreview = history.preview
    const mapPoints = mapPointProps.points
    const selectedMapPointId = mapPointProps.selectedId
    const hiddenMapPointCategories = mapPointProps.hiddenCategories

    const {
      selectedHistoryMarker,
      selectedLegalCountryCode,
      setSelectedHistoryMarker,
      handleSelectLegalCountry,
      dismissHistoryMarker,
      closeLegalCountry,
    } = useMapOverlaySelection(legalLimitsActive)
    const mapPose = useSharedValue<MapPose>({ heading: 0, pitch: 0 })
    const [cameraZoom, setCameraZoom] = useState<number>(MAP_DEFAULTS.fallbackZoom)
    const { mapViewRef, mapLayout, handleMapLayout, getViewfinderCoordinateFromMap } =
      useMapViewport()
    const lastWatchRouteSpanRef = useRef<number | null>(null)
    const syncWatchRouteSpan = useCallback(
      (latitude: number, zoom: number) => {
        const spanM = watchRouteSpanMeters(zoom, latitude, mapLayout.width)
        const previous = lastWatchRouteSpanRef.current
        if (spanM === previous) return
        if (spanM != null && previous != null && Math.abs(spanM - previous) / previous < 0.02) {
          return
        }
        lastWatchRouteSpanRef.current = spanM
        setWatchRouteSpanM(spanM)
      },
      [mapLayout.width],
    )

    useEffect(() => () => setWatchRouteSpanM(null), [])
    const settingsLoadError = useSettingsStore((s) => s.loadError)
    const mapboxToken = useMapServicesStore((s) => s.mapboxToken)
    const lastGpsLocation = useSettingsStore((s) => s.lastGpsLocation)
    const historyMetricGradientsEnabled = useSettingsStore((s) => s.historyMetricGradientsEnabled)
    const historyMetricHotRanges = useSettingsStore((s) => s.historyMetricHotRanges)
    const [openedAtMs] = useState(() => Date.now())
    const persistedFallback = useMemo(() => {
      if (!lastGpsLocation) return null
      const freshness = getGpsPositionFreshness(lastGpsLocation.timestamp, openedAtMs)
      const zoomLevel =
        freshness === 'fresh'
          ? MAP_DEFAULTS.persistedGpsFreshZoom
          : freshness === 'outdated'
            ? MAP_DEFAULTS.persistedGpsFallbackZoom
            : MAP_DEFAULTS.persistedGpsVeryOldZoom
      return {
        coordinate: [lastGpsLocation.longitude, lastGpsLocation.latitude] as [number, number],
        zoomLevel,
      }
    }, [lastGpsLocation, openedAtMs])

    const {
      gpsFix,
      cameraFix,
      accuracyFix,
      accuracyShape,
      puckStale,
      approximateGpsPuckActive,
      directionBearingDeg,
      cameraBearingDeg,
      retainedGpsBearingSourceTimestamp,
      riderFocusRows,
      mapRiders,
      trackedMapPoints,
      rideRoute,
      liveTrailShape,
      rideRouteShape,
    } = useLiveMapModel({
      liveLocations,
      latestApproximateLocation,
      savedLocation: lastGpsLocation,
      historyGpsSamples: history.gpsSamples,
      mapPoints,
      selectedMapPointId,
      hiddenMapPointCategories,
      activeNavigationTarget,
      directionPoint,
    })

    const chartZoomRoute = useChartZoomRoute(history.gpsSamples)
    const historyPanelHeight = useMainScreenStore((s) => s.historyPanelHeight)
    const cameraViewport = useMemo(
      () => ({ ...mapLayout, bottomInset: historyActive ? historyPanelHeight : undefined }),
      [historyActive, historyPanelHeight, mapLayout],
    )

    const mapStyle = useResolvedMapStyle({ ...styleProps, mode })

    const gpsHeadingMode = mapOrientationMode === 'gpsHeading'
    const phoneHeadingMode = mapOrientationMode === 'phoneHeading'
    const phoneHeadingDegRef = useRef<number | null>(null)
    const [phoneHeadingStatus, setPhoneHeadingStatus] = useState<PhoneHeadingStatus | 'idle'>(
      'idle',
    )
    const headingFollowMode = gpsHeadingMode || phoneHeadingMode
    useRenderRateWarning('MainMap')
    const getFollowHeadingDeg = useCallback(
      () =>
        gpsHeadingMode
          ? (cameraBearingDeg ?? 0)
          : phoneHeadingMode
            ? (phoneHeadingDegRef.current ?? mapPose.get().heading)
            : 0,
      [cameraBearingDeg, gpsHeadingMode, mapPose, phoneHeadingMode],
    )
    const isPhoneHeadingReady = useCallback(
      () => phoneHeadingStatus === 'ready' || phoneHeadingDegRef.current != null,
      [phoneHeadingStatus],
    )

    const isFocused = useIsFocused()

    const {
      cameraRef,
      controllerStateRef,
      currentCameraRef,
      engine,
      previewPanActiveRef,
      gpsCamera,
      followGps,
      setFollowGps,
      stopCameraAnimation,
      setFollowZoomLevel,
      recenterLive,
      fitRoute,
      getLiveFollowCamera,
      getHistoryPreviewCamera,
    } = useCameraControls({
      ref,
      cameraFix,
      persistedFallback,
      perspectiveEnabled,
      mapViewport: cameraViewport,
      mapOrientationMode,
      heading: {
        isPhoneReady: isPhoneHeadingReady,
        getFollowDeg: getFollowHeadingDeg,
        resetOnRecenter: mapOrientationMode !== 'freeRotate',
      },
      history: {
        active: historyActive,
        selectionKey: history.selectionKey,
        preview: historyPreview,
        previewRoute: history.previewRoute,
        rideRoute,
        focusRoute: chartZoomRoute,
      },
      follow: {
        updatesEnabled: isFocused && !(phoneHeadingMode && mode === 'map'),
      },
      getViewfinderCoordinateFromMap,
      onHeadingChange,
      onPerspectiveChange,
    })
    const gpsPuckBearingDeg = getGpsPuckBearing({
      orientationMode: mapOrientationMode,
      approximateFix: approximateGpsPuckActive,
      stale: puckStale,
      phoneHeadingDeg: null,
      gpsBearingDeg: directionBearingDeg,
    })

    const {
      indicators: offscreenMapIndicators,
      update: updateOffscreenMapIndicators,
      scheduleRefresh: scheduleOffscreenMapIndicatorRefresh,
      repositionForCamera: repositionOffscreenIndicatorsForCamera,
    } = useOffscreenMapIndicators({
      mapViewRef,
      currentCameraRef,
      mapLayout,
      trackedPoints: trackedMapPoints,
      enabled: isFocused && !historyActive,
    })

    const { puckBearing, syncPuckBearing } = usePuckBearing({
      orientationMode: mapOrientationMode,
      approximateFix: approximateGpsPuckActive,
      stale: puckStale,
      gpsBearingDeg: directionBearingDeg,
      phoneHeadingDegRef,
    })
    const handlePhoneHeadingChange = useCallback(
      (headingDeg: number | null) => {
        phoneHeadingDegRef.current = headingDeg
        syncPuckBearing(headingDeg)
        onPhoneHeadingChange(headingDeg)

        if (
          headingDeg == null ||
          !phoneHeadingMode ||
          historyActive ||
          controllerStateRef.current.mode.kind !== 'liveFollow'
        )
          return
        scheduleOffscreenMapIndicatorRefresh()
        engine.setTarget({ heading: headingDeg })
      },
      [
        controllerStateRef,
        engine,
        historyActive,
        onPhoneHeadingChange,
        phoneHeadingMode,
        scheduleOffscreenMapIndicatorRefresh,
        syncPuckBearing,
      ],
    )
    usePhoneHeading({
      active: isFocused && !historyActive && phoneHeadingMode,
      onHeadingChange: handlePhoneHeadingChange,
      onStatusChange: setPhoneHeadingStatus,
    })
    const { handleOffscreenIndicatorPress, handleFocusDirectionPoint } = useMainMapFocusActions({
      engine,
      currentCameraRef,
      historyActive,
      riderFocusRows,
      directionPoint,
      setFollowGps,
      recenterLive,
      onEnterMapMode,
      onMapInteraction,
    })

    const { mapOpacity, mapRevealed, revealMap } = useMapRevealAnimation()

    useNavigationDiagnosticsSync({
      gpsFix,
      courseDeg: directionBearingDeg,
      courseSourceTimestamp: retainedGpsBearingSourceTimestamp,
      phoneHeadingDegRef,
      phoneHeadingStatus,
      gpsPuckBearingDeg,
      mapPose,
      mapOrientationMode,
    })

    const { handleMapLoaded, handleCameraChanged, handleMapIdle } = useMainMapCameraEvents({
      cameraRef,
      controllerStateRef,
      currentCameraRef,
      engine,
      previewPanActiveRef,
      cameraFix,
      gpsCameraCenter: gpsCamera.centerCoordinate,
      followGps,
      getFollowHeadingDeg,
      headingFollowMode,
      historyActive,
      historyPreview,
      mode,
      perspectiveEnabled,
      phoneHeadingMode,
      mediaAssetCount: history.mediaAssets.length,
      getHistoryPreviewCamera,
      getLiveFollowCamera,
      setFollowGps,
      setFollowZoomLevel,
      onCameraSettled: mapPointProps.onCameraSettled,
      onWatchRouteSpanChange: syncWatchRouteSpan,
      onHeadingChange,
      repositionOffscreenIndicatorsForCamera,
      scheduleOffscreenMapIndicatorRefresh,
      updateOffscreenMapIndicators,
      mapPose,
      onCameraReady: revealMap,
      setCameraZoom,
    })

    const mapUnavailable = fixtureLowGraphics || !mapboxToken || settingsLoadError != null
    const mapLifecycle = useMainMapLifecycle({
      document: mapStyle,
      mapUnavailable,
      mapRevealed,
      mode,
      onStyleLoaded: handleMapLoaded,
      onMapIdle: handleMapIdle,
    })

    const { handleMapPress, handleLongPress, suppressNextMapPress } = useMapPressHandlers({
      mapViewRef,
      enabled: mode === 'map' && !historyActive,
      onRawMapPress,
      onMapPress,
      onMapInteraction,
      onLongPressTarget,
    })

    useNavigationPathFraming({ active: mode === 'map' && !historyActive, fitRoute })

    const handleTouchStart = useCallback(() => {
      onMapInteraction()
      stopCameraAnimation()
    }, [onMapInteraction, stopCameraAnimation])

    useEffect(() => {
      if (mode === 'telemetry') {
        onOffscreenMapIndicatorsChange(offscreenMapIndicators)
      }
    }, [mode, offscreenMapIndicators, onOffscreenMapIndicatorsChange])

    if (mapUnavailable) {
      const fixtureMessage = fixtureLowGraphics ? 'Turned off for this smoke flow.' : undefined
      return <MapUnavailable message={settingsLoadError ?? fixtureMessage} />
    }

    return (
      <>
        {captureMode && mapLifecycle.mapSettled && (
          <View testID="map-settled" collapsable={false} pointerEvents="none" />
        )}
        <MainMapScene
          mapOpacity={mapOpacity}
          onLayout={handleMapLayout}
          onTouchStart={handleTouchStart}
          mapViewRef={mapViewRef}
          cameraRef={cameraRef}
          mapStyle={mapStyle}
          appliedStyle={mapLifecycle.appliedStyle}
          styleReady={mapLifecycle.styleReady}
          rotationLocked={rotationLocked}
          onDidFinishLoadingStyle={mapLifecycle.handleStyleLoaded}
          onDidFinishLoadingMap={mapLifecycle.handleVisibleMapLoaded}
          onMapLoadingError={mapLifecycle.handleMapLoadError}
          onDidFinishRenderingFrame={mapLifecycle.onPartialFrame}
          onDidFinishRenderingFrameFully={mapLifecycle.onFullFrame}
          mapLoading={mapLifecycle.mapLoading}
          mapLoadFailed={mapLifecycle.mapLoadFailed}
          onRetryStyleLoad={mapLifecycle.retryStyleLoad}
          styleRetryNonce={mapLifecycle.styleRetryNonce}
          onPress={handleMapPress}
          onLongPress={handleLongPress}
          onMapIdle={mapLifecycle.handleIdle}
          onCameraChanged={handleCameraChanged}
          getLiveFollowCamera={getLiveFollowCamera}
          historyActive={historyActive}
          accuracyFix={accuracyFix}
          weatherActive={weatherActive}
          legalLimitsActive={legalLimitsActive}
          liveTrailShape={liveTrailShape}
          rideRouteShape={rideRouteShape}
          accuracyShape={accuracyShape}
          puckStale={puckStale}
          puckBearing={puckBearing}
          mapPose={mapPose}
          riders={mapRiders}
          rideRoute={rideRoute}
          history={history}
          cameraZoom={cameraZoom}
          historyMetricGradientsEnabled={historyMetricGradientsEnabled}
          historyMetricHotRanges={historyMetricHotRanges}
          directionPoint={directionPoint}
          activeNavigationTarget={activeNavigationTarget}
          selectedNavigationTarget={selectedNavigationTarget}
          mapPointProps={mapPointProps}
          onSuppressNextMapPress={suppressNextMapPress}
          onSelectMarker={setSelectedHistoryMarker}
          onSelectLegalCountry={handleSelectLegalCountry}
          onFocusDirectionPoint={handleFocusDirectionPoint}
          overlays={{
            selectedHistoryMarker,
            selectedLegalCountryCode,
            legalLimitsActive,
            weatherActive,
            showOffscreenIndicators: mode !== 'telemetry',
            offscreenMapIndicators,
            onDismissHistoryMarker: dismissHistoryMarker,
            onCloseLegalCountry: closeLegalCountry,
            onOffscreenIndicatorPress: handleOffscreenIndicatorPress,
          }}
        />
      </>
    )
  }),
)
