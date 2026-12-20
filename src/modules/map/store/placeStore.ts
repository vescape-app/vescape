import { create } from 'zustand'
import {
  deletePlace,
  getPlaces,
  upsertPlace,
  type Place,
  type PlaceIcon,
  type PlacePreset,
} from 'vescape-core'

export type { Place, PlaceIcon, PlacePreset } from 'vescape-core'

export interface SavePlaceInput {
  id: string
  preset: PlacePreset
  name: string
  icon: PlaceIcon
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
    const existing = get().places.find((p) => p.id === input.id)
    const place: Place = {
      id: input.id,
      preset: input.preset,
      name: input.name,
      icon: input.icon,
      centerLatitude: input.centerLatitude,
      centerLongitude: input.centerLongitude,
      privacyZoneEnabled: input.privacyZoneEnabled,
      privacyRadiusMeters: input.privacyRadiusMeters,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    }
    const previous = get().places
    set({
      places: previous.some((p) => p.id === place.id)
        ? previous.map((p) => (p.id === place.id ? place : p))
        : [...previous, place],
    })
    try {
      await upsertPlace(place)
    } catch (error) {
      set({ places: previous })
      throw error
    }
  },

  async remove(id) {
    const previous = get().places
    set({ places: previous.filter((p) => p.id !== id) })
    try {
      await deletePlace(id)
    } catch (error) {
      set({ places: previous })
      throw error
    }
  },
}))

export { generateId as generatePlaceId } from '@/helpers/id'
