import type { Place } from '@/modules/map/store/placeStore'

export interface PlaceChipStrip {
  places: Place[]
  showManage: boolean
}

export function buildPlaceChipStrip(places: readonly Place[], query: string): PlaceChipStrip {
  const needle = query.trim().toLowerCase()
  if (!needle) return { places: [...places], showManage: true }
  return {
    places: places.filter((place) => place.name.toLowerCase().includes(needle)),
    showManage: false,
  }
}
