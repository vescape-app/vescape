import { useMemo } from 'react'

import { MapPin } from '@/modules/map/components/MapPin'
import { getMapPointKindIcon } from '@/modules/map-points/constants/mapPointIcons'
import {
  getMapPointKindColor,
  getMapPointKindTextColor,
} from '@/modules/map-points/constants/mapPoints'
import { isMapPinKindVisible } from '@/modules/map-points/lib/mapPointVisibility'
import type { MainMapLayersProps } from '@/screens/main/map/mainMapLayerTypes'

export function MapPointLayers({
  mapPoints,
  hiddenMapPointCategories,
  selectedNavigationTarget,
  activeNavigationTarget,
  onPressMapPoint,
}: {
  mapPoints: MainMapLayersProps['mapPoints']
  hiddenMapPointCategories: MainMapLayersProps['hiddenMapPointCategories']
  selectedNavigationTarget: MainMapLayersProps['selectedNavigationTarget']
  activeNavigationTarget: MainMapLayersProps['activeNavigationTarget']
  onPressMapPoint?: MainMapLayersProps['onToggleMapPointSelection']
}) {
  const activeNavigationMapPointId =
    activeNavigationTarget?.type === 'mapPoint' ? activeNavigationTarget.point.id : null
  const selectedMapPointId =
    selectedNavigationTarget?.type === 'mapPoint' ? selectedNavigationTarget.point.id : null
  const visiblePoints = useMemo(
    () =>
      mapPoints.filter(
        (point) =>
          point.id !== selectedMapPointId &&
          point.id !== activeNavigationMapPointId &&
          isMapPinKindVisible(point.category, hiddenMapPointCategories),
      ),
    [activeNavigationMapPointId, hiddenMapPointCategories, mapPoints, selectedMapPointId],
  )

  return (
    <>
      {visiblePoints.map((point) => (
        <MapPin
          key={point.id}
          id={`center-map-point-${point.id}`}
          coordinate={[point.longitude, point.latitude]}
          color={getMapPointKindColor(point.category)}
          icon={getMapPointKindIcon(point.category)}
          iconColor={getMapPointKindTextColor(point.category)}
          onSelected={onPressMapPoint ? () => onPressMapPoint(point.id) : undefined}
        />
      ))}
    </>
  )
}
