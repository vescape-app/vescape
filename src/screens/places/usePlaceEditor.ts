import type { Camera } from '@rnmapbox/maps'
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'

import { useLocationStore } from '@/modules/location/store/locationStore'
import type { CameraPadding } from '@/modules/map/lib/cameraProfiles'
import { MAP_DEFAULTS } from '@/modules/map/constants/mapStyles'
import { getPlaceIconMeta } from '@/modules/map/lib/placeIcons'
import {
  DEFAULT_PLACE_ZOOM,
  DEFAULT_PRIVACY_RADIUS_METERS,
  radiusDiameterPx,
  radiusFitsInViewport,
  radiusToSliderIndex,
  sliderIndexToRadius,
  zoomToFitRadius,
} from '@/modules/map/lib/placeRadius'
import {
  generatePlaceId,
  usePlaceStore,
  type Place,
  type PlaceIcon,
} from '@/modules/map/store/placeStore'
import type { PlaceEditorParams } from '@/navigation/routes'

const DEFAULT_PLACE_ICON: PlaceIcon = 'pin'

function currentLocation(): [number, number] {
  const loc = useLocationStore.getState().latestApproximateLocation
  if (loc) return [loc.longitude, loc.latitude]
  return MAP_DEFAULTS.fallbackCoordinate
}

function parseCoordinate(latRaw?: string, lngRaw?: string): [number, number] | null {
  if (!latRaw || !lngRaw) return null
  const lat = Number.parseFloat(latRaw)
  const lng = Number.parseFloat(lngRaw)
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null
  return [lng, lat]
}

export function usePlaceEditor(
  params: PlaceEditorParams,
  cameraRef: RefObject<Camera | null>,
  cameraPadding: CameraPadding | null,
  onDone: () => void,
) {
  const places = usePlaceStore((s) => s.places)
  const loaded = usePlaceStore((s) => s.loaded)
  const storeLoad = usePlaceStore((s) => s.load)
  const storeSave = usePlaceStore((s) => s.save)
  const storeRemove = usePlaceStore((s) => s.remove)

  const existingPlace: Place | undefined = params.placeId
    ? places.find((p) => p.id === params.placeId)
    : undefined

  const [name, setName] = useState('')
  const [icon, setIcon] = useState<PlaceIcon>(DEFAULT_PLACE_ICON)
  const [privacyZoneEnabled, setPrivacyZoneEnabled] = useState(false)
  const [privacyRadiusMeters, setPrivacyRadiusMeters] = useState(DEFAULT_PRIVACY_RADIUS_METERS)
  const [cameraCenter, setCameraCenter] = useState<[number, number]>(
    () => parseCoordinate(params.lat, params.lng) ?? currentLocation(),
  )
  const [cameraZoom, setCameraZoom] = useState(DEFAULT_PLACE_ZOOM)
  const [viewport, setViewport] = useState({ width: 0, height: 0 })
  const [mapReady, setMapReady] = useState(false)
  const [initialized, setInitialized] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [confirmDeleteVisible, setConfirmDeleteVisible] = useState(false)

  const initializedRef = useRef(false)
  const initialCameraAppliedRef = useRef(false)
  const initialCenterRef = useRef<[number, number]>(cameraCenter)

  useEffect(() => {
    if (!loaded) void storeLoad()
  }, [loaded, storeLoad])

  const viewportMinPx = Math.min(viewport.width, viewport.height)

  useEffect(() => {
    if (!loaded || initializedRef.current) return
    initializedRef.current = true

    const paramCoord = parseCoordinate(params.lat, params.lng)
    initialCenterRef.current =
      paramCoord ??
      (existingPlace
        ? [existingPlace.centerLongitude, existingPlace.centerLatitude]
        : currentLocation())

    setName(existingPlace?.name ?? params.name?.trim() ?? '')
    setIcon(existingPlace?.icon ?? DEFAULT_PLACE_ICON)
    setPrivacyZoneEnabled(existingPlace?.privacyZoneEnabled ?? false)
    setPrivacyRadiusMeters(existingPlace?.privacyRadiusMeters ?? DEFAULT_PRIVACY_RADIUS_METERS)
    setCameraCenter(initialCenterRef.current)
    setInitialized(true)
  }, [loaded, existingPlace, params.lat, params.lng, params.name])

  useEffect(() => {
    if (!initialized || !mapReady || !cameraPadding || viewportMinPx <= 0) return
    if (initialCameraAppliedRef.current) return
    initialCameraAppliedRef.current = true
    const center = initialCenterRef.current
    cameraRef.current?.setCamera({
      centerCoordinate: center,
      zoomLevel: privacyZoneEnabled
        ? zoomToFitRadius(privacyRadiusMeters, viewportMinPx, center[1])
        : DEFAULT_PLACE_ZOOM,
      padding: cameraPadding,
      animationDuration: 0,
    })
  }, [
    initialized,
    mapReady,
    cameraPadding,
    viewportMinPx,
    privacyZoneEnabled,
    privacyRadiusMeters,
    cameraRef,
  ])

  const cameraStateRef = useRef({
    cameraCenter,
    cameraZoom,
    privacyZoneEnabled,
    privacyRadiusMeters,
  })
  useEffect(() => {
    cameraStateRef.current = { cameraCenter, cameraZoom, privacyZoneEnabled, privacyRadiusMeters }
  })

  useEffect(() => {
    if (!initialCameraAppliedRef.current || !cameraPadding || viewportMinPx <= 0) return
    const state = cameraStateRef.current
    const radiusFits =
      !state.privacyZoneEnabled ||
      radiusFitsInViewport(
        state.privacyRadiusMeters,
        state.cameraZoom,
        viewportMinPx,
        state.cameraCenter[1],
      )
    cameraRef.current?.setCamera({
      centerCoordinate: state.cameraCenter,
      zoomLevel: radiusFits
        ? state.cameraZoom
        : zoomToFitRadius(state.privacyRadiusMeters, viewportMinPx, state.cameraCenter[1]),
      padding: cameraPadding,
      animationDuration: 250,
    })
  }, [cameraPadding, viewportMinPx, cameraRef])

  const handleCameraChanged = useCallback(
    (state: { properties: { center: number[]; zoom: number } }) => {
      const [lon, lat] = state.properties.center
      setCameraCenter([lon, lat])
      setCameraZoom(state.properties.zoom)
    },
    [],
  )

  const zoomOutIfNeeded = useCallback(
    (radiusMeters: number) => {
      if (viewportMinPx <= 0 || !cameraPadding) return
      if (radiusFitsInViewport(radiusMeters, cameraZoom, viewportMinPx, cameraCenter[1])) return
      cameraRef.current?.setCamera({
        centerCoordinate: cameraCenter,
        zoomLevel: zoomToFitRadius(radiusMeters, viewportMinPx, cameraCenter[1]),
        padding: cameraPadding,
        animationDuration: 250,
      })
    },
    [cameraCenter, cameraZoom, viewportMinPx, cameraPadding, cameraRef],
  )

  const handleSliderChange = useCallback(
    (sliderIndex: number) => {
      const nextRadius = sliderIndexToRadius(sliderIndex)
      setPrivacyRadiusMeters(nextRadius)
      zoomOutIfNeeded(nextRadius)
    },
    [zoomOutIfNeeded],
  )

  const selectIcon = useCallback(
    (next: PlaceIcon) => {
      const previousLabel = getPlaceIconMeta(icon).label
      setIcon(next)
      setName((current) => {
        const trimmed = current.trim()
        return trimmed === '' || trimmed === previousLabel ? getPlaceIconMeta(next).label : current
      })
    },
    [icon],
  )

  const handleSave = useCallback(async () => {
    const trimmed = name.trim()
    if (!trimmed) return
    setSaving(true)
    setSaveError(null)
    try {
      const [lon, lat] = cameraCenter
      await storeSave({
        id: existingPlace?.id ?? generatePlaceId(),
        preset: existingPlace?.preset ?? 'custom',
        name: trimmed,
        icon,
        centerLatitude: lat,
        centerLongitude: lon,
        privacyZoneEnabled,
        privacyRadiusMeters,
      })
      onDone()
    } catch {
      setSaveError("Couldn't save. Try again.")
    } finally {
      setSaving(false)
    }
  }, [
    name,
    cameraCenter,
    existingPlace,
    storeSave,
    icon,
    privacyZoneEnabled,
    privacyRadiusMeters,
    onDone,
  ])

  const openConfirmDelete = useCallback(() => {
    setDeleteError(null)
    setConfirmDeleteVisible(true)
  }, [])

  const closeConfirmDelete = useCallback(() => {
    setDeleteError(null)
    setConfirmDeleteVisible(false)
  }, [])

  const handleDeleteConfirm = useCallback(async () => {
    if (!existingPlace || deleting) return
    setDeleting(true)
    setDeleteError(null)
    try {
      await storeRemove(existingPlace.id)
      setConfirmDeleteVisible(false)
      onDone()
    } catch {
      setDeleteError("Couldn't delete. Try again.")
    } finally {
      setDeleting(false)
    }
  }, [existingPlace, deleting, storeRemove, onDone])

  const rawCircleDiameter = privacyZoneEnabled
    ? radiusDiameterPx(privacyRadiusMeters, cameraZoom, cameraCenter[1])
    : null
  const maxRenderDiameter = Math.max(viewport.width, viewport.height, 400) * 2.2
  const circleDiameter =
    rawCircleDiameter != null ? Math.min(maxRenderDiameter, Math.max(24, rawCircleDiameter)) : null

  return {
    loaded: loaded && initialized,
    saving,
    saveError,
    deleting,
    deleteError,
    title: existingPlace ? `Edit ${existingPlace.name}` : 'New place',
    isExisting: existingPlace != null,
    existingPlaceName: existingPlace?.name ?? null,
    name,
    setName,
    icon,
    selectIcon,
    privacyZoneEnabled,
    privacyRadiusMeters,
    sliderIndex: radiusToSliderIndex(privacyRadiusMeters),
    cameraCenter,
    cameraZoom,
    circleDiameter,
    confirmDeleteVisible,
    openConfirmDelete,
    closeConfirmDelete,
    setViewport,
    setMapReady,
    handleCameraChanged,
    handleSliderChange,
    setPrivacyZoneEnabled,
    handleSave,
    handleDeleteConfirm,
  }
}
