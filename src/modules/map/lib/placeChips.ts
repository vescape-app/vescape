import type { Place } from '@/modules/map/store/placeStore'

export type PlaceChip =
  { kind: 'place'; place: Place } | { kind: 'unsetPreset'; preset: 'home' | 'work'; label: string }

export interface PlaceChipStrip {
  chips: PlaceChip[]
  showManage: boolean
}

const PRESET_LABELS = { home: 'Home', work: 'Work' } as const

function chipName(chip: PlaceChip) {
  return chip.kind === 'place' ? chip.place.name : PRESET_LABELS[chip.preset]
}

export function buildPlaceChipStrip(places: readonly Place[], query: string): PlaceChipStrip {
  const presetChip = (preset: 'home' | 'work'): PlaceChip => {
    const place = places.find((candidate) => candidate.preset === preset)
    return place
      ? { kind: 'place', place }
      : { kind: 'unsetPreset', preset, label: `Set ${PRESET_LABELS[preset]}` }
  }
  const ordered: PlaceChip[] = [
    presetChip('home'),
    presetChip('work'),
    ...places
      .filter((place) => place.preset === 'custom')
      .map((place): PlaceChip => ({ kind: 'place', place })),
  ]
  const needle = query.trim().toLowerCase()
  if (!needle) return { chips: ordered, showManage: true }
  return {
    chips: ordered.filter((chip) => chipName(chip).toLowerCase().includes(needle)),
    showManage: false,
  }
}
