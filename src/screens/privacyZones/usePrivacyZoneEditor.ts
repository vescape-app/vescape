import { useCallback, useEffect, useRef, useState } from 'react'
import { useWindowDimensions } from 'react-native'
import type { Camera } from '@rnmapbox/maps'

import {
  defaultPlaceIcon,
  generatePlaceId,
  usePlaceStore,
  type Place,
} from '@/modules/map/store/placeStore'
import {
  CIRCLE_DIAMETER_RATIO,
  DEFAULT_ZONE_ZOOM,
  radiusFromZoom,
  zoomFromRadius,
} from '@/screens/privacyZones/privacyZoneGeometry'
import { useLocationStore } from '@/modules/location/store/locationStore'
import { MAP_DEFAULTS } from '@/modules/map/constants/mapStyles'
import { buildZonePills, type PendingCustomZone } from '@/screens/privacyZones/zonePills'

function currentLocation(): [number, number] {
  const snap = useLocationStore.getState()
  const loc = snap.latestApproximateLocation
  if (loc) return [loc.longitude, loc.latitude]
  return MAP_DEFAULTS.fallbackCoordinate
}

export function usePrivacyZoneEditor() {
  const { width: screenWidth } = useWindowDimensions()
  const circleRadiusPx = (screenWidth * CIRCLE_DIAMETER_RATIO) / 2

  const zones = usePlaceStore((s) => s.places)
  const loaded = usePlaceStore((s) => s.loaded)
  const storeLoad = usePlaceStore((s) => s.load)
  const storeSave = usePlaceStore((s) => s.save)
  const storeSetPrivacyZone = usePlaceStore((s) => s.setPrivacyZone)
  const storeRemove = usePlaceStore((s) => s.remove)

  const [selectedId, setSelectedId] = useState<string>('home')
  const [pendingCustom, setPendingCustom] = useState<PendingCustomZone | null>(null)

  const [cameraCenter, setCameraCenter] = useState<[number, number]>(currentLocation)
  const [cameraZoom, setCameraZoom] = useState(DEFAULT_ZONE_ZOOM)

  const [addNameVisible, setAddNameVisible] = useState(false)
  const [addNameText, setAddNameText] = useState('')
  const [renameTarget, setRenameTarget] = useState<{ id: string; name: string } | null>(null)
  const [renameText, setRenameText] = useState('')
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [isEditing, setIsEditing] = useState(false)
  const [mapReady, setMapReady] = useState(false)
  const editStartRef = useRef<{ center: [number, number]; zoom: number } | null>(null)

  const cameraRef = useRef<Camera>(null)
  const prevSelectedRef = useRef<string | null>(null)
  useEffect(() => {
    void storeLoad()
  }, [storeLoad])

  const savedZoneForId = useCallback(
    (id: string): Place | undefined => {
      if (id === 'home') return zones.find((z) => z.preset === 'home')
      if (id === 'work') return zones.find((z) => z.preset === 'work')
      return zones.find((z) => z.id === id)
    },
    [zones],
  )

  const flyToZone = useCallback(
    (id: string, animationDuration: number) => {
      const saved = savedZoneForId(id)
      if (saved) {
        const zoom = zoomFromRadius(saved.privacyRadiusMeters, circleRadiusPx, saved.centerLatitude)
        const center: [number, number] = [saved.centerLongitude, saved.centerLatitude]
        const zoomLevel = Math.max(10, Math.min(19, zoom))
        setCameraCenter(center)
        setCameraZoom(zoomLevel)
        cameraRef.current?.setCamera({
          centerCoordinate: center,
          zoomLevel,
          animationDuration,
        })
      } else {
        const center = currentLocation()
        setCameraCenter(center)
        setCameraZoom(DEFAULT_ZONE_ZOOM)
        cameraRef.current?.setCamera({
          centerCoordinate: center,
          zoomLevel: DEFAULT_ZONE_ZOOM,
          animationDuration,
        })
      }
    },
    [circleRadiusPx, savedZoneForId],
  )

  useEffect(() => {
    if (!loaded || !mapReady) return
    const isInitial = prevSelectedRef.current === null
    if (isInitial || prevSelectedRef.current !== selectedId) {
      prevSelectedRef.current = selectedId
      flyToZone(selectedId, 0)
    }
  }, [selectedId, loaded, mapReady, flyToZone])

  const handleCameraChanged = useCallback(
    (state: { properties: { center: number[]; zoom: number } }) => {
      const [lon, lat] = state.properties.center
      setCameraCenter([lon, lat])
      setCameraZoom(state.properties.zoom)
    },
    [],
  )

  const handleSelectPill = useCallback((id: string) => {
    setSelectedId(id)
    setIsEditing(false)
  }, [])

  const handleAddPress = useCallback(() => {
    setAddNameText('')
    setAddNameVisible(true)
  }, [])

  const handleAddConfirm = useCallback(() => {
    const name = addNameText.trim()
    if (!name) return
    const id = generatePlaceId()
    setPendingCustom({ id, name })
    setSelectedId(id)
    setAddNameVisible(false)
  }, [addNameText])

  const handleRenamePress = useCallback((id: string, currentName: string) => {
    setRenameText(currentName)
    setRenameTarget({ id, name: currentName })
  }, [])

  const handleRenameConfirm = useCallback(async () => {
    if (!renameTarget) return
    const newName = renameText.trim()
    if (!newName) return
    const saved = savedZoneForId(renameTarget.id)
    if (saved) {
      await storeSave({ ...saved, name: newName })
    } else if (pendingCustom?.id === renameTarget.id) {
      setPendingCustom((p) => (p ? { ...p, name: newName } : null))
    }
    setRenameTarget(null)
  }, [renameTarget, renameText, savedZoneForId, storeSave, pendingCustom])

  const handleDeletePress = useCallback((id: string) => {
    setConfirmDeleteId(id)
  }, [])

  const handleDeleteConfirm = useCallback(async () => {
    if (!confirmDeleteId) return
    if (pendingCustom?.id === confirmDeleteId) {
      setPendingCustom(null)
      setSelectedId('home')
    } else {
      await storeRemove(confirmDeleteId)
      setSelectedId('home')
    }
    setConfirmDeleteId(null)
  }, [confirmDeleteId, pendingCustom, storeRemove])

  const handleSave = useCallback(async () => {
    setSaving(true)
    try {
      const [lon, lat] = cameraCenter
      const radius = Math.round(radiusFromZoom(cameraZoom, circleRadiusPx, lat))
      if (selectedId === 'home') {
        await storeSave({
          id: 'home',
          preset: 'home',
          name: 'Home',
          icon: defaultPlaceIcon('home'),
          centerLatitude: lat,
          centerLongitude: lon,
          privacyZoneEnabled: true,
          privacyRadiusMeters: radius,
        })
      } else if (selectedId === 'work') {
        await storeSave({
          id: 'work',
          preset: 'work',
          name: 'Work',
          icon: defaultPlaceIcon('work'),
          centerLatitude: lat,
          centerLongitude: lon,
          privacyZoneEnabled: true,
          privacyRadiusMeters: radius,
        })
      } else if (pendingCustom?.id === selectedId) {
        const { id, name } = pendingCustom
        setPendingCustom(null)
        await storeSave({
          id,
          preset: 'custom',
          name,
          icon: defaultPlaceIcon('custom'),
          centerLatitude: lat,
          centerLongitude: lon,
          privacyZoneEnabled: true,
          privacyRadiusMeters: radius,
        })
      }
      setIsEditing(false)
    } finally {
      setSaving(false)
    }
  }, [cameraCenter, cameraZoom, circleRadiusPx, selectedId, pendingCustom, storeSave])

  const handleUpdate = useCallback(async () => {
    const existing = savedZoneForId(selectedId)
    if (!existing) return
    setSaving(true)
    try {
      const [lon, lat] = cameraCenter
      const radius = Math.round(radiusFromZoom(cameraZoom, circleRadiusPx, lat))
      await storeSave({
        ...existing,
        centerLatitude: lat,
        centerLongitude: lon,
        privacyRadiusMeters: radius,
      })
      setIsEditing(false)
    } finally {
      setSaving(false)
    }
  }, [cameraCenter, cameraZoom, circleRadiusPx, selectedId, savedZoneForId, storeSave])

  const handleToggle = useCallback(async () => {
    const zone = savedZoneForId(selectedId)
    if (!zone) return
    await storeSetPrivacyZone(zone.id, !zone.privacyZoneEnabled)
  }, [selectedId, savedZoneForId, storeSetPrivacyZone])

  const handleStartEdit = useCallback(() => {
    editStartRef.current = { center: cameraCenter, zoom: cameraZoom }
    setIsEditing(true)
  }, [cameraCenter, cameraZoom])

  const handleCancelEdit = useCallback(() => {
    const snap = editStartRef.current
    if (snap) {
      cameraRef.current?.setCamera({
        centerCoordinate: snap.center,
        zoomLevel: snap.zoom,
        animationDuration: 300,
      })
    }
    setIsEditing(false)
  }, [])

  const pills = buildZonePills(zones, pendingCustom)
  const savedZone = savedZoneForId(selectedId)
  const isUnsaved =
    !savedZone &&
    (selectedId === 'home' || selectedId === 'work' || pendingCustom?.id === selectedId)

  return {
    screenWidth,
    circleDiameter: screenWidth * CIRCLE_DIAMETER_RATIO,
    cameraRef,
    cameraCenter,
    cameraZoom,
    loaded,
    saving,
    isEditing,
    isUnsaved,
    pills,
    selectedId,
    zoneEnabled: savedZone?.privacyZoneEnabled ?? false,
    addNameVisible,
    addNameText,
    renameTarget,
    renameText,
    confirmDeleteId,
    setAddNameVisible,
    setAddNameText,
    setRenameTarget,
    setRenameText,
    setConfirmDeleteId,
    setMapReady,
    handleCameraChanged,
    handleSelectPill,
    handleAddPress,
    handleAddConfirm,
    handleRenamePress,
    handleRenameConfirm,
    handleDeletePress,
    handleDeleteConfirm,
    handleSave,
    handleUpdate,
    handleToggle,
    handleStartEdit,
    handleCancelEdit,
  }
}
