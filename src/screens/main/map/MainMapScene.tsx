import Mapbox, { Camera } from '@rnmapbox/maps'
import { Fragment, type ComponentProps, type ComponentRef, type RefObject } from 'react'
import { ActivityIndicator, Animated, Pressable, StyleSheet, Text, View } from 'react-native'

import { theme } from '@/constants/theme'
import { MAP_DEFAULTS } from '@/modules/map/constants/mapStyles'
import { InMapLayerHostContext } from '@/components/map/inMapLayer'
import { MainMapLayers } from '@/screens/main/map/MainMapLayers'
import { MainMapOverlays } from '@/screens/main/map/MainMapOverlays'
import { MapBaseStyleLayers } from '@/screens/main/map/MapBaseStyleLayers'
import { SatelliteImageryLayer } from '@/screens/main/map/SatelliteImageryLayer'
import type { MainMapHistoryProps, MainMapPointsProps } from '@/screens/main/map/MainMap'
import type { CameraSnapshot } from '@/screens/main/map/useCameraControls'
import type { MapStyleDocument } from '@/screens/main/map/mapStyleLifecycle'
import type { useResolvedMapStyle } from '@/screens/main/map/useResolvedMapStyle'

type LayerProps = ComponentProps<typeof MainMapLayers>
type OverlayProps = ComponentProps<typeof MainMapOverlays>
type MapViewProps = ComponentProps<typeof Mapbox.MapView>

interface MainMapSceneProps {
  mapOpacity: Animated.Value
  onLayout: ComponentProps<typeof Animated.View>['onLayout']
  onTouchStart: ComponentProps<typeof Animated.View>['onTouchStart']
  mapViewRef: RefObject<ComponentRef<typeof Mapbox.MapView> | null>
  cameraRef: RefObject<Camera | null>
  mapStyle: ReturnType<typeof useResolvedMapStyle>
  appliedStyle: MapStyleDocument
  styleReady: boolean
  rotationLocked: boolean
  onDidFinishLoadingStyle: MapViewProps['onDidFinishLoadingStyle']
  onDidFinishLoadingMap: MapViewProps['onDidFinishLoadingMap']
  onMapLoadingError: MapViewProps['onMapLoadingError']
  onDidFinishRenderingFrame: MapViewProps['onDidFinishRenderingFrame']
  onDidFinishRenderingFrameFully: MapViewProps['onDidFinishRenderingFrameFully']
  mapLoading: boolean
  mapLoadFailed: boolean
  onRetryStyleLoad: () => void
  styleRetryNonce: number
  onPress: MapViewProps['onPress']
  onLongPress: MapViewProps['onLongPress']
  onMapIdle: MapViewProps['onMapIdle']
  onCameraChanged: MapViewProps['onCameraChanged']
  getLiveFollowCamera: () => CameraSnapshot
  historyActive: boolean
  accuracyFix: LayerProps['accuracyFix']
  weatherActive: boolean
  legalLimitsActive: boolean
  liveTrailShape: LayerProps['liveTrailShape']
  rideRouteShape: LayerProps['rideRouteShape']
  accuracyShape: LayerProps['accuracyShape']
  puckStale: LayerProps['puckStale']
  puckBearing: LayerProps['puckBearing']
  mapPose: LayerProps['mapPose']
  riders: LayerProps['riders']
  rideRoute: LayerProps['rideRoute']
  history: MainMapHistoryProps
  cameraZoom: number
  historyMetricGradientsEnabled: boolean
  historyMetricHotRanges: LayerProps['historyMetricHotRanges']
  directionPoint: LayerProps['directionPoint']
  activeNavigationTarget: LayerProps['activeNavigationTarget']
  selectedNavigationTarget: LayerProps['selectedNavigationTarget']
  mapPointProps: MainMapPointsProps
  onSuppressNextMapPress: LayerProps['onSuppressNextMapPress']
  onSelectMarker: LayerProps['onSelectMarker']
  onSelectLegalCountry: LayerProps['onSelectLegalCountry']
  onFocusDirectionPoint: LayerProps['onFocusDirectionPoint']
  overlays: OverlayProps
}

export function MainMapScene({
  mapOpacity,
  onLayout,
  onTouchStart,
  mapViewRef,
  cameraRef,
  mapStyle,
  appliedStyle,
  styleReady,
  rotationLocked,
  onDidFinishLoadingStyle,
  onDidFinishLoadingMap,
  onMapLoadingError,
  onDidFinishRenderingFrame,
  onDidFinishRenderingFrameFully,
  mapLoading,
  mapLoadFailed,
  onRetryStyleLoad,
  styleRetryNonce,
  onPress,
  onLongPress,
  onMapIdle,
  onCameraChanged,
  getLiveFollowCamera,
  historyActive,
  accuracyFix,
  weatherActive,
  legalLimitsActive,
  liveTrailShape,
  rideRouteShape,
  accuracyShape,
  puckStale,
  puckBearing,
  mapPose,
  riders,
  rideRoute,
  history,
  cameraZoom,
  historyMetricGradientsEnabled,
  historyMetricHotRanges,
  directionPoint,
  activeNavigationTarget,
  selectedNavigationTarget,
  mapPointProps,
  onSuppressNextMapPress,
  onSelectMarker,
  onSelectLegalCountry,
  onFocusDirectionPoint,
  overlays,
}: MainMapSceneProps) {
  return (
    <View style={styles.container} onLayout={onLayout} onTouchStart={onTouchStart}>
      <Animated.View style={[styles.container, { opacity: mapOpacity }]}>
        <Mapbox.MapView
          key={styleRetryNonce}
          ref={mapViewRef}
          surfaceView={false}
          style={styles.map}
          styleURL={appliedStyle.styleURL}
          styleJSON={appliedStyle.styleJSON}
          pitchEnabled={false}
          rotateEnabled={!rotationLocked}
          compassEnabled={false}
          scaleBarEnabled={false}
          logoEnabled={mapStyle.mapDetailsVisible}
          logoPosition={{ bottom: 8, left: 8 }}
          attributionEnabled={mapStyle.mapDetailsVisible}
          attributionPosition={{ bottom: 8, left: 92 }}
          onDidFinishLoadingStyle={onDidFinishLoadingStyle}
          onDidFinishLoadingMap={onDidFinishLoadingMap}
          onMapLoadingError={onMapLoadingError}
          onDidFinishRenderingFrame={onDidFinishRenderingFrame}
          onDidFinishRenderingFrameFully={onDidFinishRenderingFrameFully}
          onPress={onPress}
          onLongPress={onLongPress}
          onMapIdle={onMapIdle}
          onCameraChanged={onCameraChanged}
        >
          <Camera
            ref={cameraRef}
            defaultSettings={{ ...getLiveFollowCamera() }}
            maxZoomLevel={MAP_DEFAULTS.maxZoom}
            animationMode="easeTo"
          />
          {styleReady && (
            <Fragment key={mapStyle.styleSignature}>
              {mapStyle.isSatelliteOverlay && (
                <SatelliteImageryLayer paint={mapStyle.satelliteImageryPaint} />
              )}
              <MapBaseStyleLayers
                enabled={!mapStyle.isMapy}
                existingLayerIds={mapStyle.existingLayerIds}
                styleKey={mapStyle.styleKey}
                isOneDark={mapStyle.isOneDark}
                isSatellite={mapStyle.isSatellite}
                isSatelliteOverlay={mapStyle.isSatelliteOverlay}
                mapDetailsVisible={mapStyle.mapDetailsVisible}
                satelliteRoadLineOpacity={mapStyle.satelliteRoadLineOpacity}
              />
              <InMapLayerHostContext value>
                <MainMapLayers
                  historyActive={historyActive}
                  isMapy={mapStyle.isMapy}
                  isOneDark={mapStyle.isOneDark}
                  isSatellite={mapStyle.isSatelliteOverlay}
                  showBuildings3d={mapStyle.showBuildings3d && !mapStyle.isMapy}
                  weatherActive={weatherActive}
                  legalLimitsActive={legalLimitsActive}
                  liveTrailShape={liveTrailShape}
                  rideRouteShape={rideRouteShape}
                  accuracyFix={accuracyFix}
                  accuracyShape={accuracyShape}
                  puckStale={puckStale}
                  puckBearing={puckBearing}
                  mapPose={mapPose}
                  riders={riders}
                  rideRoute={rideRoute}
                  rideTelemetrySamples={history.telemetrySamples}
                  activeHistoryMapMetric={history.activeMapMetric}
                  rideMarkers={history.markers}
                  rideGpsSamples={history.gpsSamples}
                  mediaAssets={history.mediaAssets}
                  favoriteRanges={history.favoriteRanges}
                  mapZoom={cameraZoom}
                  historyMetricGradientsEnabled={historyMetricGradientsEnabled}
                  historyMetricHotRanges={historyMetricHotRanges}
                  directionPoint={directionPoint}
                  activeNavigationTarget={activeNavigationTarget}
                  selectedNavigationTarget={selectedNavigationTarget}
                  mapPoints={mapPointProps.points}
                  hiddenMapPointCategories={mapPointProps.hiddenCategories}
                  onToggleMapPointSelection={mapPointProps.onToggleSelection}
                  onSelectPlace={mapPointProps.onSelectPlace}
                  onSuppressNextMapPress={onSuppressNextMapPress}
                  onSelectMarker={onSelectMarker}
                  onOpenMedia={history.onOpenMedia}
                  onSelectLegalCountry={onSelectLegalCountry}
                  onFocusDirectionPoint={onFocusDirectionPoint}
                />
              </InMapLayerHostContext>
            </Fragment>
          )}
        </Mapbox.MapView>
        <MainMapOverlays {...overlays} />
      </Animated.View>
      {mapLoading && !mapLoadFailed && (
        <View style={styles.styleLoading} pointerEvents="none">
          <ActivityIndicator size="small" color={theme.neutral.textMuted} />
        </View>
      )}
      {mapLoadFailed && (
        <View style={styles.styleLoadFailed}>
          <Text allowFontScaling={false} style={styles.styleLoadFailedTitle}>
            Map style failed to load
          </Text>
          <Pressable
            onPress={onRetryStyleLoad}
            style={({ pressed }) => [
              styles.styleLoadFailedButton,
              pressed && styles.styleLoadFailedButtonPressed,
            ]}
          >
            <Text allowFontScaling={false} style={styles.styleLoadFailedButtonText}>
              Retry
            </Text>
          </Pressable>
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    ...StyleSheet.absoluteFill,
  },
  map: {
    ...StyleSheet.absoluteFill,
  },
  styleLoading: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.alpha(theme.palette.mono.black, 0.3),
  },
  styleLoadFailed: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.alpha(theme.palette.mono.black, 0.6),
    paddingHorizontal: 28,
  },
  styleLoadFailedTitle: {
    color: theme.palette.mono.white,
    fontSize: 16,
    fontWeight: '600',
  },
  styleLoadFailedButton: {
    marginTop: 16,
    backgroundColor: theme.neutral.surfaceDeep,
    paddingHorizontal: 24,
    paddingVertical: 10,
    borderRadius: 10,
  },
  styleLoadFailedButtonPressed: {
    opacity: 0.7,
  },
  styleLoadFailedButtonText: {
    color: theme.neutral.textPrimary,
    fontSize: 14,
    fontWeight: '600',
  },
})
