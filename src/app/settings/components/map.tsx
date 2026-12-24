import Mapbox, { Camera, MapView } from '@rnmapbox/maps'
import { SlidersHorizontalIcon } from 'phosphor-react-native'
import { useCallback, useRef, useState, type ComponentRef } from 'react'
import { StyleSheet, View } from 'react-native'
import { useSharedValue } from 'react-native-reanimated'
import { Text } from '@/components/base/Text'
import type { MapPoint, NavigationProfile } from 'vescape-core'

import { IconButton } from '@/components/base/IconButton'
import { EdgeDrawer } from '@/components/overlays/EdgeDrawer'
import { GlassBlurScope, GlassBlurTarget, GlassSurface } from '@/components/overlays/GlassSurface'
import { useTriggerRef } from '@/components/overlays/measureTrigger'
import { ChipRow, ToggleRow, ValueRow } from '@/components/dev/ShowcaseControls'
import { RiderSignalPins } from '@/modules/ride-together/components/RiderMapLayers'
import { MapStyleSwitch } from '@/modules/map/components/MapStyleSwitch'
import { NavigationProfileSelector } from '@/modules/map/components/NavigationProfileSelector'
import { BLANK_STYLE, MAP_STYLES, type MapStyleKey } from '@/modules/map/constants/mapStyles'
import {
  getSatelliteDarkMapStyle,
  getSatelliteImageryPaint,
} from '@/modules/map/constants/satelliteDarkMapStyle'
import { ONE_DARK_MAP_STYLE } from '@/modules/map/constants/oneDarkMapStyle'
import { theme } from '@/constants/theme'
import { useThemeStore } from '@/hooks/useTheme'
import type { MapSelection } from '@/modules/map/lib/mapSelection'
import { mapStyleForTheme } from '@/modules/map/lib/mapTheme'
import type { HistoryMetricKey } from '@/modules/history/lib/metricColorScale'
import {
  FIXTURE_ACCURACY_FIX,
  FIXTURE_ACCURACY_SHAPE,
  FIXTURE_CAMERA_CENTER,
  FIXTURE_CAMERA_ZOOM,
  FIXTURE_DIRECTION_POINT,
  FIXTURE_FAVORITE_RANGES,
  FIXTURE_GPS_PUCK_BEARING_DEG,
  FIXTURE_HISTORY_METRIC_HOT_RANGES,
  FIXTURE_LIVE_TRAIL_SHAPE,
  FIXTURE_MAP_POINTS,
  FIXTURE_MEDIA_ASSETS,
  FIXTURE_RIDE_GPS_SAMPLES,
  FIXTURE_RIDE_MARKERS,
  FIXTURE_RIDE_ROUTE,
  FIXTURE_RIDE_ROUTE_SHAPE,
  FIXTURE_RIDE_TELEMETRY_SAMPLES,
  FIXTURE_PIN_ROWS,
  FIXTURE_RELAY_CLOCK,
  FIXTURE_RIDERS,
} from '@/screens/showcase/mapShowcaseFixtures'
import { MainMapLayers, HistoryMapLayers } from '@/screens/main/map/MainMapLayers'
import { SatelliteImageryLayer } from '@/screens/main/map/SatelliteImageryLayer'
import { DASH } from '@/helpers/format'

const HISTORY_METRIC_OPTIONS: { key: HistoryMetricKey; label: string }[] = [
  { key: 'speed', label: 'Speed' },
  { key: 'duty', label: 'Duty' },
  { key: 'battery', label: 'Battery' },
  { key: 'tempMotor', label: 'Motor temp' },
  { key: 'tempController', label: 'Controller temp' },
  { key: 'motorCurrent', label: 'Motor current' },
  { key: 'batteryCurrent', label: 'Battery current' },
]

const TARGET_PIN_OPTIONS = ['Dropped pin', 'Park']

const DROPPED_TARGET: MapSelection = {
  ...FIXTURE_DIRECTION_POINT,
  type: 'coordinate',
  id: 'fixture-dropped-target',
  title: 'Dropped pin',
  subtitle: null,
}

const PARK_TARGET: MapSelection = {
  ...FIXTURE_DIRECTION_POINT,
  type: 'place',
  id: 'fixture-park',
  title: 'Park',
  subtitle: null,
  category: 'park',
}

export default function MapComponentsShowcase() {
  const [styleKey, setStyleKey] = useState<MapStyleKey>('onedark')
  const resolvedTheme = useThemeStore((state) => state.resolvedTheme)
  const mapPose = useSharedValue({ heading: 0, pitch: 0 })
  const puckBearing = useSharedValue<number | null>(FIXTURE_GPS_PUCK_BEARING_DEG)
  const [styleExpanded, setStyleExpanded] = useState(false)
  const [weatherActive, setWeatherActive] = useState(false)
  const [puckStale, setPuckStale] = useState(false)
  const [legalLimitsActive, setLegalLimitsActive] = useState(false)
  const [targetPin, setTargetPin] = useState<string>('Dropped pin')
  const [navigating, setNavigating] = useState(true)
  const [selectedPoint, setSelectedPoint] = useState<MapPoint | null>(null)
  const target: MapSelection = selectedPoint
    ? {
        type: 'mapPoint',
        id: selectedPoint.id,
        latitude: selectedPoint.latitude,
        longitude: selectedPoint.longitude,
        title: selectedPoint.category,
        subtitle: null,
        point: selectedPoint,
      }
    : targetPin === 'Park'
      ? PARK_TARGET
      : DROPPED_TARGET
  const [activeHistoryMapMetric, setActiveHistoryMapMetric] = useState<HistoryMetricKey>('speed')
  const [lastEvent, setLastEvent] = useState<string | null>(null)
  const [sheetVisible, setSheetVisible] = useState(false)
  const [glassVisible, setGlassVisible] = useState(true)
  const [navigationProfile, setNavigationProfile] = useState<NavigationProfile>('walking')
  const cameraRef = useRef<ComponentRef<typeof Camera>>(null)
  const moreTriggerRef = useTriggerRef()

  const handleMapLoaded = useCallback(() => {
    cameraRef.current?.setCamera({
      centerCoordinate: FIXTURE_CAMERA_CENTER,
      zoomLevel: FIXTURE_CAMERA_ZOOM,
      animationDuration: 0,
    })
  }, [])

  const renderedStyleKey = mapStyleForTheme(styleKey, resolvedTheme)
  const selectedStyle = MAP_STYLES.find((s) => s.key === styleKey) ?? MAP_STYLES[0]
  const isMapy = renderedStyleKey === 'mapy'
  const isOneDark = renderedStyleKey === 'onedark'
  const isSatellite = renderedStyleKey === 'satellite'
  const useCustomJSON = isMapy || isOneDark || isSatellite
  const showBuildings3d = renderedStyleKey === 'outdoors' || isOneDark

  return (
    <GlassBlurScope>
      <View style={styles.container}>
        <GlassBlurTarget style={StyleSheet.absoluteFill}>
          <MapView
            surfaceView={false}
            style={StyleSheet.absoluteFill}
            styleURL={
              useCustomJSON
                ? undefined
                : renderedStyleKey === 'outdoors'
                  ? Mapbox.StyleURL.Outdoors
                  : (selectedStyle.styleURL ?? undefined)
            }
            styleJSON={
              isOneDark
                ? ONE_DARK_MAP_STYLE
                : isMapy
                  ? BLANK_STYLE
                  : isSatellite
                    ? getSatelliteDarkMapStyle()
                    : undefined
            }
            pitchEnabled={false}
            rotateEnabled={false}
            compassEnabled={false}
            scaleBarEnabled={false}
            logoEnabled={false}
            attributionEnabled={false}
            onDidFinishLoadingMap={handleMapLoaded}
          >
            <Camera
              ref={cameraRef}
              defaultSettings={{
                centerCoordinate: FIXTURE_CAMERA_CENTER,
                zoomLevel: FIXTURE_CAMERA_ZOOM,
              }}
              animationMode="none"
            />
            {isSatellite && <SatelliteImageryLayer paint={getSatelliteImageryPaint()} />}
            <MainMapLayers
              historyActive={false}
              isMapy={isMapy}
              isOneDark={isOneDark}
              isSatellite={isSatellite}
              showBuildings3d={showBuildings3d}
              weatherActive={weatherActive}
              legalLimitsActive={legalLimitsActive}
              liveTrailShape={FIXTURE_LIVE_TRAIL_SHAPE}
              rideRouteShape={null}
              accuracyFix={FIXTURE_ACCURACY_FIX}
              accuracyShape={FIXTURE_ACCURACY_SHAPE}
              puckStale={puckStale}
              puckBearing={puckBearing}
              mapPose={mapPose}
              riders={FIXTURE_RIDERS}
              rideRoute={[]}
              rideTelemetrySamples={[]}
              activeHistoryMapMetric={activeHistoryMapMetric}
              rideMarkers={[]}
              rideGpsSamples={[]}
              mediaAssets={[]}
              favoriteRanges={[]}
              mapZoom={FIXTURE_CAMERA_ZOOM}
              historyMetricGradientsEnabled
              historyMetricHotRanges={FIXTURE_HISTORY_METRIC_HOT_RANGES}
              directionPoint={navigating ? target : null}
              activeNavigationTarget={navigating ? target : null}
              selectedNavigationTarget={navigating ? null : target}
              mapPoints={FIXTURE_MAP_POINTS}
              hiddenMapPointCategories={[]}
              onToggleMapPointSelection={(id) =>
                setSelectedPoint((current) =>
                  current?.id === id
                    ? null
                    : (FIXTURE_MAP_POINTS.find((point) => point.id === id) ?? null),
                )
              }
              onSelectPlace={() => {}}
              onSuppressNextMapPress={() => {}}
              onSelectMarker={() => {}}
              onOpenMedia={() => {}}
              onSelectLegalCountry={() => {}}
              onFocusDirectionPoint={() => {}}
            />
            <RiderSignalPins rows={FIXTURE_PIN_ROWS} clock={FIXTURE_RELAY_CLOCK} />
            <HistoryMapLayers
              rideRouteShape={FIXTURE_RIDE_ROUTE_SHAPE}
              rideRoute={FIXTURE_RIDE_ROUTE}
              rideTelemetrySamples={FIXTURE_RIDE_TELEMETRY_SAMPLES}
              activeHistoryMapMetric={activeHistoryMapMetric}
              rideMarkers={FIXTURE_RIDE_MARKERS}
              rideGpsSamples={FIXTURE_RIDE_GPS_SAMPLES}
              mediaAssets={FIXTURE_MEDIA_ASSETS}
              favoriteRanges={FIXTURE_FAVORITE_RANGES}
              mapZoom={FIXTURE_CAMERA_ZOOM}
              historyMetricGradientsEnabled
              historyMetricHotRanges={FIXTURE_HISTORY_METRIC_HOT_RANGES}
              onSuppressNextMapPress={() => {}}
              onSelectMarker={(selection) => setLastEvent(`Marker: ${selection.marker.type}`)}
              onOpenMedia={(asset) => setLastEvent(`Media: ${asset.filename}`)}
              highContrastRoutes={isSatellite}
            />
          </MapView>
        </GlassBlurTarget>

        {glassVisible ? (
          <GlassSurface style={styles.glassSample}>
            <Text style={styles.glassTitle}>Glass surface</Text>
            <Text style={styles.hint}>
              Blurs the map behind it. Falls back to a solid tint below Android 12.
            </Text>
          </GlassSurface>
        ) : null}

        <View style={styles.topRight} pointerEvents="box-none">
          <MapStyleSwitch
            activeKey={styleKey}
            expanded={styleExpanded}
            onToggle={() => setStyleExpanded((v) => !v)}
            onSelect={(key) => {
              setStyleKey(key)
              setStyleExpanded(false)
            }}
          />
          <NavigationProfileSelector
            activeProfile={navigationProfile}
            onSelect={(profile) => {
              setNavigationProfile(profile)
              setLastEvent(`Navigation Profile: ${profile}`)
            }}
          />
          <NavigationProfileSelector
            activeProfile={navigationProfile}
            open
            onSelect={(profile) => {
              setNavigationProfile(profile)
              setLastEvent(`Navigation Profile (open): ${profile}`)
            }}
          />
          <View ref={moreTriggerRef} collapsable={false}>
            <IconButton
              icon={SlidersHorizontalIcon}
              size="md"
              onPress={() => setSheetVisible(true)}
              style={styles.floatingButton}
            />
          </View>
        </View>

        <EdgeDrawer
          visible={sheetVisible}
          triggerRef={moreTriggerRef}
          title="Map options"
          onClose={() => setSheetVisible(false)}
        >
          <ToggleRow label="Weather radar" value={weatherActive} onToggle={setWeatherActive} />
          <ToggleRow label="Stale puck" value={puckStale} onToggle={setPuckStale} />
          <ToggleRow
            label="Legal limits"
            value={legalLimitsActive}
            onToggle={setLegalLimitsActive}
          />
          <ChipRow
            label="Route metric"
            options={HISTORY_METRIC_OPTIONS.map((m) => m.label)}
            selected={
              HISTORY_METRIC_OPTIONS.find((m) => m.key === activeHistoryMapMetric)?.label ?? 'Speed'
            }
            onSelect={(label) => {
              const match = HISTORY_METRIC_OPTIONS.find((m) => m.label === label)
              if (match) setActiveHistoryMapMetric(match.key)
            }}
          />
          <ChipRow
            label="Navigation target"
            options={TARGET_PIN_OPTIONS}
            selected={targetPin}
            onSelect={(label) => {
              setSelectedPoint(null)
              setTargetPin(label)
            }}
          />
          <ToggleRow label="Navigating" value={navigating} onToggle={setNavigating} />
          <ToggleRow label="Glass surface" value={glassVisible} onToggle={setGlassVisible} />
          <ValueRow label="Last interaction" value={lastEvent ?? DASH} />
          <Text style={styles.hint}>
            Turn off Navigating to preview the selection reticle. Tap a Map Point to select it.
          </Text>
        </EdgeDrawer>
      </View>
    </GlassBlurScope>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.neutral.bg },
  topRight: {
    position: 'absolute',
    top: 12,
    right: 12,
    alignItems: 'flex-end',
    gap: 8,
  },
  floatingButton: {
    backgroundColor: theme.alpha(theme.neutral.surfaceDeep, 0.85),
  },
  glassSample: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 32,
    gap: 4,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  glassTitle: {
    color: theme.neutral.textPrimary,
    fontSize: 15,
    fontWeight: '900',
  },
  hint: {
    color: theme.neutral.textMuted,
    fontSize: 12,
    lineHeight: 17,
  },
})
