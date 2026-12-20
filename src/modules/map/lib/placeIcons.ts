import {
  BarbellIcon,
  BriefcaseIcon,
  ChargingStationIcon,
  CoffeeIcon,
  HouseIcon,
  MapPinIcon,
  StarIcon,
  TreeIcon,
  type Icon,
} from 'phosphor-react-native'

import { theme, type ThemeColor } from '@/constants/theme'
import type { PlaceIcon } from '@/modules/map/store/placeStore'

export interface PlaceIconMeta {
  key: PlaceIcon
  label: string
  icon: Icon
  color: ThemeColor
}

export const PLACE_ICON_OPTIONS: readonly PlaceIconMeta[] = [
  { key: 'home', label: 'Home', icon: HouseIcon, color: theme.palette.green.color },
  { key: 'work', label: 'Work', icon: BriefcaseIcon, color: theme.palette.sky.color },
  { key: 'pin', label: 'Pin', icon: MapPinIcon, color: theme.palette.purple.color },
  {
    key: 'charging',
    label: 'Charging',
    icon: ChargingStationIcon,
    color: theme.palette.amber.color,
  },
  { key: 'coffee', label: 'Coffee', icon: CoffeeIcon, color: theme.palette.orange.color },
  { key: 'park', label: 'Park', icon: TreeIcon, color: theme.palette.teal.color },
  { key: 'gym', label: 'Gym', icon: BarbellIcon, color: theme.palette.pink.color },
  { key: 'star', label: 'Favorite', icon: StarIcon, color: theme.palette.yellow.color },
]

const ICON_BY_KEY: Record<PlaceIcon, PlaceIconMeta> = Object.fromEntries(
  PLACE_ICON_OPTIONS.map((option) => [option.key, option]),
) as Record<PlaceIcon, PlaceIconMeta>

export function getPlaceIconMeta(icon: PlaceIcon): PlaceIconMeta {
  return ICON_BY_KEY[icon] ?? ICON_BY_KEY.pin
}
