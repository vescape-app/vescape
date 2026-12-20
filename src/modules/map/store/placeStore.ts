import { create } from 'zustand'
import {
  deletePlace,
  getPlaces,
  setPlacePrivacyZone,
  upsertPlace,
  type Place,
  type PlaceIcon,
  type PlacePreset,
} from 'vescape-core'

export type { Place, PlaceIcon, PlacePreset } from 'vescape-core'

export function defaultPlaceIcon(preset: PlacePreset): PlaceIcon {
  if (preset === 'home') return 'home'
  if (preset === 'work') return 'work'
  return 'pin'
}

export interface SavePlaceInput {
  id: string
  preset: PlacePreset
  name: string
  icon?: PlaceIcon
  centerLatitude: number
  centerLongitude: number
  privacyZoneEnabled: boolean
  privacyRadiusMeters: number
}

interface PlaceState {
  places: Place[]
  loaded: boolean
}

interface PlaceActions {
  load(): Promise<void>
  save(input: SavePlaceInput): Promise<void>
  setPrivacyZone(id: string, enabled: boolean, radiusMeters?: number): Promise<void>
  remove(id: string): Promise<void>
}

export const usePlaceStore = create<PlaceState & PlaceActions>((set, get) => ({
  places: [],
  loaded: false,

  async load() {
    const places = await getPlaces()
    set({ places, loaded: true })
  },

  async save(input) {
    const now = Date.now()
    const existing =
      get().places.find((p) => p.id === input.id) ??
      (input.preset !== 'custom' ? get().places.find((p) => p.preset === input.preset) : undefined)
    const place: Place = {
      id: existing?.id ?? input.id,
      preset: input.preset,
      name: input.name,
      icon: input.icon ?? existing?.icon ?? defaultPlaceIcon(input.preset),
      centerLatitude: input.centerLatitude,
      centerLongitude: input.centerLongitude,
      privacyZoneEnabled: input.privacyZoneEnabled,
      privacyRadiusMeters: input.privacyRadiusMeters,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    }
    set((s) => {
      const exists = s.places.some((p) => p.id === place.id)
      return {
        places: exists
          ? s.places.map((p) => (p.id === place.id ? place : p))
          : [...s.places, place],
      }
    })
    await upsertPlace(place)
  },

  async setPrivacyZone(id, enabled, radiusMeters) {
    const place = get().places.find((p) => p.id === id)
    if (!place) return
    const nextRadius = radiusMeters ?? place.privacyRadiusMeters
    const updatedAt = Date.now()
    set((s) => ({
      places: s.places.map((p) =>
        p.id === id
          ? { ...p, privacyZoneEnabled: enabled, privacyRadiusMeters: nextRadius, updatedAt }
          : p,
      ),
    }))
    await setPlacePrivacyZone(id, enabled, nextRadius)
  },

  async remove(id) {
    set((s) => ({ places: s.places.filter((p) => p.id !== id) }))
    await deletePlace(id)
  },
}))

export { generateId as generatePlaceId } from '@/helpers/id'
