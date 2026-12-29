import type { MapPoint, MapPointPatch } from 'vescape-core'

import { savedPlaceSelection, type MapSelection } from '@/modules/map/lib/mapSelection'
import { useMapStore } from '@/modules/map/store/mapStore'
import type { Place } from '@/modules/map/store/placeStore'
import { getMapPointKindLabel } from '@/modules/map-points/constants/mapPoints'
import { useMapPointStore } from '@/modules/map-points/store/mapPointStore'
import { enterMapMode, type MapRef } from '@/screens/main/mainMode'
import { selectTargetPanel, useMainScreenStore } from '@/screens/main/mainScreenStore'
import { closeMapPanel } from '@/screens/main/map/mapPanel'
import type { OffscreenMapIndicatorState } from '@/screens/main/map/offscreenMapIndicators'

type TargetUpdate = (target: MapSelection) => MapSelection

export function updateSelectedTarget(update: TargetUpdate) {
  useMainScreenStore.getState().updateTargetPanel((panel) => {
    const target = update(panel.target)
    return target === panel.target ? panel : { ...panel, target }
  })
}

export function updateActiveTarget(update: TargetUpdate) {
  const { activeNavigationTarget, setActiveNavigationTarget } = useMainScreenStore.getState()
  if (activeNavigationTarget) setActiveNavigationTarget(update(activeNavigationTarget))
}

export function selectMapTarget(target: MapSelection, mapRef: MapRef, editing = false) {
  closeMapPanel(mapRef)
  if (target.type === 'mapPoint') useMapPointStore.getState().selectMapPoint(target.id)
  else useMapPointStore.getState().clearSelectedMapPoints()
  useMainScreenStore.getState().openMapPanel({ kind: 'target', target, editing })
}

export function clearMapTarget() {
  useMapPointStore.getState().clearSelectedMapPoints()
  const store = useMainScreenStore.getState()
  if (!selectTargetPanel(store)) return
  store.dismissTransientPanel()
  store.dismissTop()
}

export function editMapPointTarget(editing: boolean) {
  useMainScreenStore.getState().updateTargetPanel((panel) => ({ ...panel, editing }))
}

export function mapPointSelection(point: MapPoint) {
  return {
    type: 'mapPoint',
    id: point.id,
    latitude: point.latitude,
    longitude: point.longitude,
    title: point.name?.trim() || getMapPointKindLabel(point.category),
    subtitle: point.description ?? null,
    point,
  } satisfies MapSelection
}

export function toggleMapPointTarget(id: string, mapRef: MapRef) {
  const { mapPoints, selectedMapPointId } = useMapPointStore.getState()
  const point = mapPoints.find((candidate) => candidate.id === id)
  if (!point || selectedMapPointId === id) clearMapTarget()
  else selectMapTarget(mapPointSelection(point), mapRef)
}

export function togglePlaceTarget(place: Place, mapRef: MapRef) {
  const current = selectTargetPanel(useMainScreenStore.getState())?.target
  if (current?.type === 'savedPlace' && current.placeId === place.id) clearMapTarget()
  else selectMapTarget(savedPlaceSelection(place), mapRef)
}

export function removeMapPointTarget(id: string) {
  const { activeNavigationTarget, setActiveNavigationTarget } = useMainScreenStore.getState()
  if (activeNavigationTarget?.type === 'mapPoint' && activeNavigationTarget.point.id === id) {
    setActiveNavigationTarget(null)
  }
  clearMapTarget()
  void useMapPointStore.getState().removeMapPoint(id)
}

export async function voteMapPoint(id: string, reaction: 'up' | 'down' | null) {
  const point = await useMapPointStore.getState().setMapPointReaction(id, reaction)
  if (!point) return
  updateSelectedTarget((current) =>
    current.type === 'mapPoint' && current.id === id
      ? { ...current, ...mapPointSelection(point) }
      : current,
  )
}

export async function saveMapPoint(id: string, patch: MapPointPatch) {
  const point = await useMapPointStore.getState().editMapPoint(id, patch)
  if (!point) return null
  const next = mapPointSelection(point)
  updateSelectedTarget((current) =>
    current.type === 'mapPoint' && current.id === id ? next : current,
  )
  updateActiveTarget((current) =>
    current.type === 'mapPoint' && current.point.id === id
      ? { ...current, title: next.title, subtitle: next.subtitle, point }
      : current,
  )
  return point
}

export async function navigateToTarget(target: MapSelection) {
  await useMapStore.getState().setDirectionPoint(target.latitude, target.longitude)
  useMainScreenStore.getState().setActiveNavigationTarget({
    ...target,
    id: `direction-${target.id}`,
    title: target.type === 'coordinate' ? 'Direction point' : target.title,
  })
  clearMapTarget()
}

export function cancelNavigation() {
  useMainScreenStore.getState().setActiveNavigationTarget(null)
  void useMapStore.getState().clearDirectionPoint()
}

export function focusMapCoordinate(coordinate: [number, number], mapRef: MapRef) {
  useMainScreenStore.getState().dismissTransientPanel()
  clearMapTarget()
  enterMapMode(mapRef)
  mapRef.current?.focusCoordinate(coordinate)
}

export function focusOffscreenIndicator(indicator: OffscreenMapIndicatorState, mapRef: MapRef) {
  if (indicator.type !== 'gps') {
    focusMapCoordinate(indicator.coordinate.value, mapRef)
    return
  }
  useMainScreenStore.getState().dismissTransientPanel()
  clearMapTarget()
  mapRef.current?.recenterLive({ resetPadding: true })
}
