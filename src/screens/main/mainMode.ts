import type { RefObject } from 'react'

import { useMainScreenStore } from '@/screens/main/mainScreenStore'
import type { MainMapHandle } from '@/screens/main/map/MainMap'

export type MapRef = RefObject<MainMapHandle | null>

export function enterMapMode(mapRef: MapRef) {
  const { mode, enterMode } = useMainScreenStore.getState()
  if (mode === 'map') return
  enterMode('map')
  if (mode === 'weather' || mode === 'legalLimits') {
    requestAnimationFrame(() => mapRef.current?.recenterLive())
  }
}

export function exitMapMode(mapRef: MapRef) {
  useMainScreenStore.getState().enterMode('telemetry')
  mapRef.current?.recenterLive()
}

export function enterWeatherMode(mapRef: MapRef) {
  useMainScreenStore.getState().enterMode('weather')
  mapRef.current?.focusWeather()
}

export function enterLegalLimitsMode(mapRef: MapRef) {
  useMainScreenStore.getState().enterMode('legalLimits')
  mapRef.current?.focusLegalLimits()
}

export function returnToLive(mapRef: MapRef, options?: { resetPadding: boolean }) {
  useMainScreenStore.getState().enterMode('telemetry')
  requestAnimationFrame(() => mapRef.current?.recenterLive(options))
}
