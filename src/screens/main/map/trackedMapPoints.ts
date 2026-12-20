import { CrosshairSimpleIcon, type Icon } from 'phosphor-react-native'
import { createElement } from 'react'
import { View } from 'react-native'
import type { MapPoint } from 'vescape-core'
import { DEFAULT_RAIL_COLOR_ID } from '@/modules/board/lib/railColor'

import { distanceMeters } from '@/helpers/mapGeometry'
import type { DirectionPoint } from '@/modules/map/store/mapStore'
import { NEARBY_RIDER_MAX_DISTANCE_M, type RosterRider } from '@/modules/ride-together/lib/roster'
import type { MapSelection } from '@/modules/map/lib/mapSelection'
import { accentColors, type ResolvedAccentColors } from '@/constants/theme'
import { riderMapColor } from '@/modules/ride-together/lib/riderColor'
import {
  getMapPointKindIcon,
  getPlaceCategoryIcon,
} from '@/modules/map-points/constants/mapPointIcons'
import {
  getMapPointKindColor,
  getMapPointKindTextColor,
} from '@/modules/map-points/constants/mapPoints'

import {
  DESTINATION_POINT_COLOR,
  DESTINATION_POINT_TEXT_COLOR,
  GPS_POINT_COLOR,
  type TrackedMapPoint,
} from '@/screens/main/map/offscreenMapIndicators'
import { getPlaceIconMeta } from '@/modules/map/lib/placeIcons'

const RiderDotIcon: Icon = ({ color }) =>
  createElement(View, { style: { width: 16, height: 16, borderRadius: 8, backgroundColor: color } })

export function buildGpsTrackedPoint(
  coordinate: { longitude: number; latitude: number } | null,
  riderColor: string | null,
  accents?: ResolvedAccentColors,
): TrackedMapPoint[] {
  if (!coordinate) return []
  const color = riderColor ?? accents?.[DEFAULT_RAIL_COLOR_ID].color ?? GPS_POINT_COLOR
  return [
    {
      id: 'gps',
      type: 'gps',
      coordinate: [coordinate.longitude, coordinate.latitude],
      color,
      textColor: color,
      icon: CrosshairSimpleIcon,
    },
  ]
}

export function buildMapPointTrackedPoint(
  point: MapPoint,
  id: string,
  accents?: ResolvedAccentColors,
): TrackedMapPoint {
  return {
    id,
    type: 'mapPoint',
    coordinate: [point.longitude, point.latitude],
    color: getMapPointKindColor(point.category, accents ?? accentColors.dark),
    textColor: getMapPointKindTextColor(point.category, accents ?? accentColors.dark),
    icon: getMapPointKindIcon(point.category),
  }
}

function directionTrackedPoint(
  coordinate: [number, number],
  riderColor: string | null,
  accents?: ResolvedAccentColors,
  icon = getMapPointKindIcon('direction'),
): TrackedMapPoint {
  return {
    id: 'direction',
    type: 'direction',
    coordinate,
    color: riderColor ?? accents?.green.color ?? DESTINATION_POINT_COLOR,
    textColor: riderColor ?? accents?.green.text ?? DESTINATION_POINT_TEXT_COLOR,
    icon,
  }
}

export function buildActiveNavigationPoint({
  activeNavigationTarget,
  directionPoint,
  mapPoints,
  riderColor,
  accents,
}: {
  activeNavigationTarget: MapSelection | null
  directionPoint: DirectionPoint | null
  mapPoints: MapPoint[]
  riderColor: string | null
  accents?: ResolvedAccentColors
}): TrackedMapPoint | null {
  if (!activeNavigationTarget) {
    if (!directionPoint) return null
    return directionTrackedPoint(
      [directionPoint.longitude, directionPoint.latitude],
      riderColor,
      accents,
    )
  }
  if (activeNavigationTarget.type === 'mapPoint') {
    const point =
      mapPoints.find((candidate) => candidate.id === activeNavigationTarget.id) ??
      activeNavigationTarget.point
    return buildMapPointTrackedPoint(point, `navigation-map-point-${point.id}`, accents)
  }
  return directionTrackedPoint(
    [activeNavigationTarget.longitude, activeNavigationTarget.latitude],
    riderColor,
    accents,
    activeNavigationTarget.type === 'place'
      ? getPlaceCategoryIcon(activeNavigationTarget.category)
      : activeNavigationTarget.type === 'savedPlace'
        ? getPlaceIconMeta(activeNavigationTarget.icon).icon
        : undefined,
  )
}

function withinArrowDistance(
  ownCoordinate: { latitude: number; longitude: number } | null | undefined,
  point: { lat: number; lng: number },
): boolean {
  if (!ownCoordinate) return true
  return (
    distanceMeters(ownCoordinate, { latitude: point.lat, longitude: point.lng }) <=
    NEARBY_RIDER_MAX_DISTANCE_M
  )
}

export function buildRiderPoints(
  riders: RosterRider[],
  accents?: ResolvedAccentColors,
  ownCoordinate?: { latitude: number; longitude: number } | null,
): TrackedMapPoint[] {
  return riders.flatMap((rider) => {
    const presence = rider.presence
    if (!presence || !withinArrowDistance(ownCoordinate, presence)) return []
    const color = riderMapColor(rider, accents)
    return [
      {
        id: `rider-${rider.id}`,
        type: 'rider' as const,
        coordinate: [presence.lng, presence.lat] as [number, number],
        color,
        textColor: color,
        icon: RiderDotIcon,
      },
    ]
  })
}

export function buildRiderTargetPoints(
  riders: RosterRider[],
  accents?: ResolvedAccentColors,
  ownCoordinate?: { latitude: number; longitude: number } | null,
): TrackedMapPoint[] {
  return riders.flatMap((rider) => {
    const presence = rider.presence
    const target = presence?.target
    if (
      !presence ||
      !target ||
      !withinArrowDistance(ownCoordinate, presence) ||
      !withinArrowDistance(ownCoordinate, target)
    ) {
      return []
    }
    const color = riderMapColor(rider, accents)
    return [
      {
        id: `rider-target-${rider.id}`,
        type: 'riderTarget' as const,
        coordinate: [target.lng, target.lat] as [number, number],
        color,
        textColor: color,
        icon: getMapPointKindIcon('direction'),
      },
    ]
  })
}
