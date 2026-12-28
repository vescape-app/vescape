import { LineLayer, ShapeSource } from '@rnmapbox/maps'
import { CircleIcon, WarningIcon } from 'phosphor-react-native'
import { useMemo } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import Animated, { withTiming } from 'react-native-reanimated'

import { InMapMarker } from '@/components/map/InMapMarker'
import { theme, type ThemeColor } from '@/constants/theme'
import { useResolvedColor, useResolvedNeutralColors } from '@/hooks/useTheme'
import {
  NAVIGATION_TARGET_PIN_SIZE,
  NavigationTargetPin,
} from '@/modules/map/components/NavigationTargetPin'
import { MapTargetReticle } from '@/modules/map/components/MapTargetReticle'
import { MAP_DEFAULTS } from '@/modules/map/constants/mapStyles'
import {
  getMapPointKindIcon,
  getPlaceCategoryIcon,
} from '@/modules/map-points/constants/mapPointIcons'
import {
  getMapPointKindColor,
  getMapPointKindTextColor,
} from '@/modules/map-points/constants/mapPoints'
import type { MapSelection } from '@/modules/map/lib/mapSelection'
import { useMapStore } from '@/modules/map/store/mapStore'
import { navigationPathShape } from '@/modules/map/lib/navigationPath'
import { useNavigationDiagnosticsStore } from '@/modules/map/store/navigationDiagnosticsStore'
import type { MainMapLayersProps } from '@/screens/main/map/mainMapLayerTypes'
import { getPlaceIconMeta } from '@/modules/map/lib/placeIcons'

/**
 * @parity /watch/wearos/src/main/java/app/vescape/wear/Palette.kt `NavColor`
 * @parity /watch/watchos/Palette.swift `nav`
 */
export const NAVIGATION_ROUTE_COLOR = theme.map.user

const NAVIGATION_CASING_WIDTH = MAP_DEFAULTS.navigationWidth + 4

const NAVIGATION_DOT_SPACING_PX = 11

function navigationDots(lineWidth: number): [number, number] {
  return [0, NAVIGATION_DOT_SPACING_PX / lineWidth]
}

const PENDING_TARGET_ENTERING_MS = 260
const pendingTargetEntering = () => {
  'worklet'
  return {
    initialValues: { opacity: 0, transform: [{ scale: 1.8 }] },
    animations: {
      opacity: withTiming(1, { duration: PENDING_TARGET_ENTERING_MS }),
      transform: [{ scale: withTiming(1, { duration: PENDING_TARGET_ENTERING_MS }) }],
    },
  }
}

function TargetMarker({
  coordinate,
  target,
  color,
  iconColor,
  pending = false,
  failed = false,
  onPress,
}: {
  coordinate: [number, number]
  target: MapSelection | null
  color: ThemeColor
  iconColor: ThemeColor
  pending?: boolean
  failed?: boolean
  onPress?: () => void
}) {
  const category = target?.type === 'mapPoint' ? target.point.category : null
  const icon = category
    ? getMapPointKindIcon(category)
    : target?.type === 'place'
      ? getPlaceCategoryIcon(target.category, CircleIcon)
      : target?.type === 'savedPlace'
        ? getPlaceIconMeta(target.icon).icon
        : undefined
  const neutral = useResolvedNeutralColors()
  const pinColor = useResolvedColor(
    failed ? theme.status.warning.color : category ? getMapPointKindColor(category) : color,
  )
  const pinIconColor = useResolvedColor(
    failed ? theme.status.warning.text : category ? getMapPointKindTextColor(category) : iconColor,
  )
  const marker = pending ? (
    <MapTargetReticle
      color={pinColor}
      fill={theme.alpha(neutral.surfaceDeep, 0.4)}
      icon={icon === CircleIcon ? undefined : icon}
      iconColor={pinIconColor}
    />
  ) : (
    <NavigationTargetPin
      color={pinColor}
      iconColor={pinIconColor}
      fill={theme.alpha(neutral.surfaceDeep, 0.6)}
      icon={failed ? WarningIcon : icon}
    />
  )

  return (
    <InMapMarker coordinate={coordinate} animationMs={pending ? PENDING_TARGET_ENTERING_MS : 0}>
      <View style={pending ? undefined : styles.markerFrame} pointerEvents="box-none">
        <Animated.View
          entering={pending ? pendingTargetEntering : undefined}
          pointerEvents="box-none"
        >
          {onPress ? (
            <Pressable
              onPress={onPress}
              accessibilityRole="button"
              accessibilityLabel={target?.title ?? 'Direction point'}
            >
              {marker}
            </Pressable>
          ) : (
            marker
          )}
        </Animated.View>
      </View>
    </InMapMarker>
  )
}

export function NavigationMapLayers({
  directionPoint,
  activeNavigationTarget,
  selectedNavigationTarget,
  directionColor,
  directionTextColor,
  routeColor,
  onFocusDirectionPoint,
  onPressMapPoint,
}: {
  directionPoint: MainMapLayersProps['directionPoint']
  activeNavigationTarget: MainMapLayersProps['activeNavigationTarget']
  selectedNavigationTarget: MainMapLayersProps['selectedNavigationTarget']
  directionColor: string
  directionTextColor: string
  routeColor: string
  onFocusDirectionPoint: MainMapLayersProps['onFocusDirectionPoint']
  onPressMapPoint?: MainMapLayersProps['onToggleMapPointSelection']
}) {
  const neutral = useResolvedNeutralColors()
  const navigation = useMapStore((state) => state.navigation)
  const navigationNearTarget = useMapStore((state) => state.navigationNearTarget)
  const navigationFailed = navigation != null && navigation.status !== 'ready'
  const progress = useMapStore((state) => state.routeProgress)
  const showConnector = useNavigationDiagnosticsStore((state) => state.showProjectionConnector)
  const gpsFix = useNavigationDiagnosticsStore((state) =>
    state.showProjectionConnector ? state.gpsFix : null,
  )
  const navigationShape = useMemo(
    () => (navigationNearTarget ? null : navigationPathShape(navigation, progress)),
    [navigation, navigationNearTarget, progress],
  )
  const connector =
    showConnector && progress && gpsFix
      ? {
          type: 'Feature' as const,
          geometry: {
            type: 'LineString' as const,
            coordinates: [
              [gpsFix.longitude, gpsFix.latitude],
              [progress.longitude, progress.latitude],
            ],
          },
          properties: {},
        }
      : null

  const selectedAtDirectionPoint =
    directionPoint != null &&
    selectedNavigationTarget?.longitude === directionPoint.longitude &&
    selectedNavigationTarget.latitude === directionPoint.latitude
  const mapPointPress = (target: MapSelection | null) =>
    target?.type === 'mapPoint' && onPressMapPoint
      ? () => onPressMapPoint(target.point.id)
      : undefined

  return (
    <>
      {directionPoint && navigationShape && (
        <ShapeSource id="center-navigation-source" shape={navigationShape} lineMetrics>
          <LineLayer
            id="center-navigation-casing"
            style={{
              lineOpacity: ['get', 'opacity'],
              lineColor: theme.alpha(neutral.surfaceDeep, 0.85),
              lineWidth: NAVIGATION_CASING_WIDTH,
              lineCap: 'round',
              lineJoin: 'round',
              lineDasharray: navigationDots(NAVIGATION_CASING_WIDTH),
            }}
          />
          <LineLayer
            id="center-navigation-line"
            style={{
              lineOpacity: ['get', 'opacity'],
              lineColor: routeColor,
              lineWidth: MAP_DEFAULTS.navigationWidth,
              lineCap: 'round',
              lineJoin: 'round',
              lineDasharray: navigationDots(MAP_DEFAULTS.navigationWidth),
            }}
          />
        </ShapeSource>
      )}
      {connector && directionPoint && (
        <ShapeSource id="navigation-projection-source" shape={connector}>
          <LineLayer
            id="navigation-projection-line"
            style={{ lineColor: routeColor, lineOpacity: 0.8, lineWidth: 3 }}
          />
        </ShapeSource>
      )}
      {directionPoint && !selectedAtDirectionPoint && (
        <TargetMarker
          coordinate={[directionPoint.longitude, directionPoint.latitude]}
          target={activeNavigationTarget}
          color={directionColor}
          iconColor={directionTextColor}
          failed={navigationFailed}
          onPress={
            activeNavigationTarget?.type === 'mapPoint'
              ? mapPointPress(activeNavigationTarget)
              : onFocusDirectionPoint
          }
        />
      )}
      {selectedNavigationTarget && (
        <TargetMarker
          key={selectedNavigationTarget.id}
          coordinate={[selectedNavigationTarget.longitude, selectedNavigationTarget.latitude]}
          target={selectedNavigationTarget}
          color={directionColor}
          iconColor={directionTextColor}
          pending
          onPress={mapPointPress(selectedNavigationTarget)}
        />
      )}
    </>
  )
}

const styles = StyleSheet.create({
  markerFrame: { height: NAVIGATION_TARGET_PIN_SIZE * 2 },
})
