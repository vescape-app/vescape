import { FillExtrusionLayer, RasterLayer, RasterSource } from '@rnmapbox/maps'

import { useMapServicesStore } from '@/modules/map/store/mapServicesStore'
import { theme } from '@/constants/theme'
import { useResolvedAccentColors } from '@/hooks/useTheme'
import { riderMapColor } from '@/modules/ride-together/lib/riderColor'
import { useSelectedBoardRailColor } from '@/modules/ride-together/lib/selectedBoardRailColor'
import { PlacesMapLayer } from '@/modules/map/components/PlacesMapLayer'
import { LegalLimitsMapLayer } from '@/modules/legal/components/LegalLimitsMapLayer'
import { MapPin } from '@/modules/map/components/MapPin'
import { MAP_DEFAULTS } from '@/modules/map/constants/mapStyles'
import type { Place } from '@/modules/map/store/placeStore'
import { useSettingsStore } from '@/modules/settings/store/settingsStore'
import { getMapPointKindIcon } from '@/modules/map-points/constants/mapPointIcons'
import { RadarRangeRings } from '@/modules/weather/components/RadarRangeRings'
import { RainViewerOverlay } from '@/modules/weather/components/RainViewerOverlay'
import { HistoryMapLayers } from '@/screens/main/map/HistoryMapLayers'
import { LiveMapLayers } from '@/screens/main/map/LiveMapLayers'
import { MapPointLayers } from '@/screens/main/map/MapPointLayers'
import { NAVIGATION_ROUTE_COLOR, NavigationMapLayers } from '@/screens/main/map/NavigationMapLayers'
import {
  DESTINATION_POINT_COLOR,
  DESTINATION_POINT_TEXT_COLOR,
} from '@/screens/main/map/offscreenMapIndicators'
import type { MainMapLayersProps } from '@/screens/main/map/mainMapLayerTypes'

const NO_MARKERS: MainMapLayersProps['rideMarkers'] = []

export { HistoryMapLayers }

function BaseTerrainLayers({
  isMapy,
  isOneDark,
  showBuildings3d,
}: Pick<MainMapLayersProps, 'isMapy' | 'isOneDark' | 'showBuildings3d'>) {
  const mapyTileUrlTemplate = useMapServicesStore((state) => state.mapyTileUrlTemplate)
  return (
    <>
      {showBuildings3d && (
        <FillExtrusionLayer
          id="center-3d-buildings"
          sourceLayerID="building"
          minZoomLevel={14}
          maxZoomLevel={22}
          style={{
            fillExtrusionColor: isOneDark ? theme.map.buildingDark : theme.map.buildingLight,
            fillExtrusionHeight: ['coalesce', ['get', 'height'], 12],
            fillExtrusionBase: ['coalesce', ['get', 'min_height'], 0],
            fillExtrusionOpacity: isOneDark ? 0.65 : 0.42,
            fillExtrusionVerticalGradient: true,
          }}
        />
      )}
      {isMapy && mapyTileUrlTemplate ? (
        <RasterSource
          id="center-mapy-tiles"
          tileUrlTemplates={[mapyTileUrlTemplate]}
          tileSize={256}
          maxZoomLevel={MAP_DEFAULTS.maxZoom}
        >
          <RasterLayer
            id="center-mapy-tiles-layer"
            sourceID="center-mapy-tiles"
            style={{ rasterOpacity: 1 }}
          />
        </RasterSource>
      ) : null}
    </>
  )
}

function RiderTargetPins({ riders }: { riders: MainMapLayersProps['riders'] }) {
  const accents = useResolvedAccentColors()
  return (
    <>
      {riders.map((rider) => {
        if (!rider.presence?.target) return null
        const color = riderMapColor(rider, accents)
        return (
          <MapPin
            key={`center-rider-target-${rider.id}-${color}`}
            id={`center-rider-target-${rider.id}`}
            coordinate={[rider.presence.target.lng, rider.presence.target.lat]}
            color={color}
            icon={getMapPointKindIcon('direction')}
          />
        )
      })}
    </>
  )
}

export function MainMapLayers(props: MainMapLayersProps) {
  const {
    historyActive,
    isMapy,
    isOneDark,
    isSatellite,
    showBuildings3d,
    weatherActive,
    legalLimitsActive,
    riders,
    onSelectLegalCountry,
  } = props
  const onPressMapPoint =
    weatherActive || legalLimitsActive
      ? undefined
      : (id: string) => {
          props.onSuppressNextMapPress()
          props.onToggleMapPointSelection(id)
        }
  const riderColor = useSelectedBoardRailColor()
  const showHistoryMapMarkers = useSettingsStore((state) => state.showHistoryMapMarkers)
  const showPlacesOnMap = useSettingsStore((state) => state.showPlacesOnMap)
  const hiddenPlaceIds = [props.selectedNavigationTarget, props.activeNavigationTarget].flatMap(
    (target) => (target?.type === 'savedPlace' ? [target.placeId] : []),
  )
  const onSelectPlace =
    historyActive || !onPressMapPoint
      ? undefined
      : (place: Place) => {
          props.onSuppressNextMapPress()
          props.onSelectPlace(place)
        }

  return (
    <>
      <BaseTerrainLayers isMapy={isMapy} isOneDark={isOneDark} showBuildings3d={showBuildings3d} />
      <RainViewerOverlay visible={weatherActive} />
      <RadarRangeRings visible={weatherActive} fix={props.accuracyFix} />
      {legalLimitsActive ? <LegalLimitsMapLayer onSelectCountry={onSelectLegalCountry} /> : null}
      {showPlacesOnMap ? (
        <PlacesMapLayer hiddenPlaceIds={hiddenPlaceIds} onSelectPlace={onSelectPlace} />
      ) : null}
      {historyActive ? (
        <HistoryMapLayers
          rideRouteShape={props.rideRouteShape}
          rideRoute={props.rideRoute}
          rideTelemetrySamples={props.rideTelemetrySamples}
          activeHistoryMapMetric={props.activeHistoryMapMetric}
          rideMarkers={showHistoryMapMarkers ? props.rideMarkers : NO_MARKERS}
          rideGpsSamples={props.rideGpsSamples}
          mediaAssets={props.mediaAssets}
          favoriteRanges={props.favoriteRanges}
          mapZoom={props.mapZoom}
          historyMetricGradientsEnabled={props.historyMetricGradientsEnabled}
          historyMetricHotRanges={props.historyMetricHotRanges}
          onSuppressNextMapPress={props.onSuppressNextMapPress}
          onSelectMarker={props.onSelectMarker}
          onOpenMedia={props.onOpenMedia}
          highContrastRoutes={isSatellite}
        />
      ) : (
        <>
          <NavigationMapLayers
            directionPoint={props.directionPoint}
            activeNavigationTarget={props.activeNavigationTarget}
            selectedNavigationTarget={props.selectedNavigationTarget}
            directionColor={riderColor ?? DESTINATION_POINT_COLOR}
            directionTextColor={riderColor ?? DESTINATION_POINT_TEXT_COLOR}
            routeColor={riderColor ?? NAVIGATION_ROUTE_COLOR}
            onFocusDirectionPoint={props.onFocusDirectionPoint}
            onPressMapPoint={onPressMapPoint}
          />
          <LiveMapLayers
            liveTrailShape={props.liveTrailShape}
            accuracyFix={props.accuracyFix}
            accuracyShape={props.accuracyShape}
            puckStale={props.puckStale}
            puckBearing={props.puckBearing}
            mapPose={props.mapPose}
            riders={riders}
            highContrastRoutes={isSatellite}
          />
          <RiderTargetPins riders={riders} />
          <MapPointLayers
            mapPoints={props.mapPoints}
            hiddenMapPointCategories={props.hiddenMapPointCategories}
            selectedNavigationTarget={props.selectedNavigationTarget}
            activeNavigationTarget={props.directionPoint ? props.activeNavigationTarget : null}
            onPressMapPoint={onPressMapPoint}
          />
        </>
      )}
    </>
  )
}
