import type { Camera } from '@rnmapbox/maps'
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'

import { useLocationStore } from '@/modules/location/store/locationStore'
import { MAP_DEFAULTS } from '@/modules/map/constants/mapStyles'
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
  defaultPlaceIcon,
  generatePlaceId,
  usePlaceStore,
  type Place,
  type PlaceIcon,
  type PlacePreset,
} from '@/modules/map/store/placeStore'
import type { PlaceEditorParams } from '@/navigation/routes'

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

function resolvePreset(raw?: string): 'home' | 'work' | null {
  if (raw === 'home' || raw === 'work') return raw
  return null
}

function defaultPresetName(preset: PlacePreset): string {
  if (preset === 'home') return 'Home'
  if (preset === 'work') return 'Work'
  return ''
}

export function usePlaceEditor(
  params: PlaceEditorParams,
  cameraRef: RefObject<Camera | null>,
  onDone: () => void,
) {
  const places = usePlaceStore((s) => s.places)
  const loaded = usePlaceStore((s) => s.loaded)
  const storeLoad = usePlaceStore((s) => s.load)
  const storeSave = usePlaceStore((s) => s.save)
  const storeRemove = usePlaceStore((s) => s.remove)

  const paramPreset = resolvePreset(params.preset)
  const existingPlace: Place | undefined = params.placeId
    ? places.find((p) => p.id === params.placeId)
    : paramPreset
      ? places.find((p) => p.preset === paramPreset)
      : undefined
  const effectivePreset: PlacePreset = existingPlace?.preset ?? paramPreset ?? 'custom'

  const [name, setName] = useState('')
  const [icon, setIcon] = useState<PlaceIcon>(() => defaultPlaceIcon(effectivePreset))
  const [privacyZoneEnabled, setPrivacyZoneEnabled] = useState(effectivePreset !== 'custom')
  const [privacyRadiusMeters, setPrivacyRadiusMeters] = useState(DEFAULT_PRIVACY_RADIUS_METERS)
  const [cameraCenter, setCameraCenter] = useState<[number, number]>(
    () => parseCoordinate(params.lat, params.lng) ?? currentLocation(),
  )
  const [cameraZoom, setCameraZoom] = useState(DEFAULT_PLACE_ZOOM)
  const [mapSize, setMapSize] = useState({ width: 0, height: 0 })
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
  const initialZoomRef = useRef<number>(DEFAULT_PLACE_ZOOM)

  useEffect(() => {
    if (!loaded) void storeLoad()
  }, [loaded, storeLoad])

  const viewportMinPx = Math.min(mapSize.width, mapSize.height)

  useEffect(() => {
    if (!loaded || initializedRef.current) return
    initializedRef.current = true

    const initialName =
      existingPlace?.name ?? params.name?.trim() ?? defaultPresetName(effectivePreset)
    const initialIcon = existingPlace?.icon ?? defaultPlaceIcon(effectivePreset)
    const initialPrivacyEnabled = existingPlace
      ? existingPlace.privacyZoneEnabled
      : effectivePreset !== 'custom'
    const initialRadius = existingPlace
      ? existingPlace.privacyRadiusMeters
      : DEFAULT_PRIVACY_RADIUS_METERS
    const paramCoord = parseCoordinate(params.lat, params.lng)
    const initialCenter: [number, number] =
      paramCoord ??
      (existingPlace
        ? [existingPlace.centerLongitude, existingPlace.centerLatitude]
        : currentLocation())
    const fitViewport = viewportMinPx > 0 ? viewportMinPx : 340
    const initialZoom = initialPrivacyEnabled
      ? zoomToFitRadius(initialRadius, fitViewport, initialCenter[1])
      : DEFAULT_PLACE_ZOOM

    initialCenterRef.current = initialCenter
    initialZoomRef.current = initialZoom

    setName(initialName)
    setIcon(initialIcon)
    setPrivacyZoneEnabled(initialPrivacyEnabled)
    setPrivacyRadiusMeters(initialRadius)
    setCameraCenter(initialCenter)
    setCameraZoom(initialZoom)
    setInitialized(true)
  }, [loaded, existingPlace, effectivePreset, params.lat, params.lng, params.name, viewportMinPx])

  useEffect(() => {
    if (!initialized || !mapReady || initialCameraAppliedRef.current) return
    initialCameraAppliedRef.current = true
    cameraRef.current?.setCamera({
      centerCoordinate: initialCenterRef.current,
      zoomLevel: initialZoomRef.current,
      animationDuration: 0,
    })
  }, [initialized, mapReady, cameraRef])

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
      if (viewportMinPx <= 0) return
      if (radiusFitsInViewport(radiusMeters, cameraZoom, viewportMinPx, cameraCenter[1])) return
      const targetZoom = zoomToFitRadius(radiusMeters, viewportMinPx, cameraCenter[1])
      cameraRef.current?.setCamera({
        centerCoordinate: cameraCenter,
        zoomLevel: targetZoom,
        animationDuration: 250,
      })
    },
    [cameraCenter, cameraZoom, viewportMinPx, cameraRef],
  )

  const handleSliderChange = useCallback(
    (sliderIndex: number) => {
      const nextRadius = sliderIndexToRadius(sliderIndex)
      setPrivacyRadiusMeters(nextRadius)
      zoomOutIfNeeded(nextRadius)
    },
    [zoomOutIfNeeded],
  )

  const handleTogglePrivacyZone = useCallback(
    (nextEnabled: boolean) => {
      setPrivacyZoneEnabled(nextEnabled)
      if (nextEnabled) zoomOutIfNeeded(privacyRadiusMeters)
    },
    [privacyRadiusMeters, zoomOutIfNeeded],
  )

  const handleSave = useCallback(async () => {
    const trimmed = name.trim()
    if (!trimmed) return
    setSaving(true)
    setSaveError(null)
    try {
      const [lon, lat] = cameraCenter
      const id =
        existingPlace?.id ?? (effectivePreset === 'custom' ? generatePlaceId() : effectivePreset)
      await storeSave({
        id,
        preset: effectivePreset,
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
    effectivePreset,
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

  const title = existingPlace
    ? `Edit ${existingPlace.name}`
    : effectivePreset === 'home'
      ? 'Set Home'
      : effectivePreset === 'work'
        ? 'Set Work'
        : 'New place'

  const rawCircleDiameter = privacyZoneEnabled
    ? radiusDiameterPx(privacyRadiusMeters, cameraZoom, cameraCenter[1])
    : null
  const maxRenderDiameter = Math.max(mapSize.width, mapSize.height, 400) * 2.2
  const circleDiameter =
    rawCircleDiameter != null ? Math.min(maxRenderDiameter, Math.max(24, rawCircleDiameter)) : null

  return {
    loaded: loaded && initialized,
    saving,
    saveError,
    deleting,
    deleteError,
    title,
    isExisting: existingPlace != null,
    existingPlaceName: existingPlace?.name ?? null,
    name,
    setName,
    icon,
    setIcon,
    privacyZoneEnabled,
    privacyRadiusMeters,
    sliderIndex: radiusToSliderIndex(privacyRadiusMeters),
    cameraCenter,
    cameraZoom,
    circleDiameter,
    confirmDeleteVisible,
    openConfirmDelete,
    closeConfirmDelete,
    setMapSize,
    setMapReady,
    handleCameraChanged,
    handleSliderChange,
    handleTogglePrivacyZone,
    handleSave,
    handleDeleteConfirm,
  }
}
