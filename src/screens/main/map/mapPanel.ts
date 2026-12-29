import { useMapPointStore } from '@/modules/map-points/store/mapPointStore'
import type { MapRef } from '@/screens/main/mainMode'
import {
  selectAddPanel,
  selectTargetPanel,
  useMainScreenStore,
} from '@/screens/main/mainScreenStore'

const ADD_MENU_ZOOM = 0.45

export function dismissTopMapPanel(mapRef: MapRef) {
  const dismissed = useMainScreenStore.getState().dismissTop()
  if (dismissed?.kind === 'add' && dismissed.zoomed) mapRef.current?.zoomBy(-ADD_MENU_ZOOM)
  if (dismissed?.kind === 'target') useMapPointStore.getState().clearSelectedMapPoints()
}

export function closeMapPanel(mapRef: MapRef) {
  while (useMainScreenStore.getState().mapPanel) dismissTopMapPanel(mapRef)
}

export function openMapPanel(kind: 'filter' | 'add', mapRef: MapRef) {
  closeMapPanel(mapRef)
  if (kind === 'add') mapRef.current?.zoomBy(ADD_MENU_ZOOM)
  useMainScreenStore.getState().openMapPanel(kind === 'add' ? { kind, zoomed: true } : { kind })
}

export function openSearch(mapRef: MapRef) {
  const over = selectTargetPanel(useMainScreenStore.getState())
  if (!over) closeMapPanel(mapRef)
  useMainScreenStore.getState().openMapPanel({ kind: 'search', over })
}

export function openAddMenuAt(target: { latitude: number; longitude: number }, mapRef: MapRef) {
  mapRef.current?.centerCoordinatePreservingCamera([target.longitude, target.latitude])
  useMapPointStore.getState().clearSelectedMapPoints()
  const zoomed = selectAddPanel(useMainScreenStore.getState())?.zoomed ?? false
  useMainScreenStore.getState().openMapPanel({ kind: 'add', zoomed })
}

export function aimAddMenu(target: { latitude: number; longitude: number }, mapRef: MapRef) {
  if (!selectAddPanel(useMainScreenStore.getState())) return false
  mapRef.current?.centerCoordinatePreservingCamera([target.longitude, target.latitude])
  return true
}
