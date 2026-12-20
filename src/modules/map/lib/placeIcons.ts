import {
  BarbellIcon,
  BeerSteinIcon,
  BriefcaseIcon,
  ChargingStationIcon,
  CoffeeIcon,
  ForkKnifeIcon,
  GraduationCapIcon,
  HouseIcon,
  MapPinIcon,
  StarIcon,
  StorefrontIcon,
  TreeIcon,
  UsersThreeIcon,
  WrenchIcon,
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
  { key: 'pin', label: 'Spot', icon: MapPinIcon, color: theme.settingsIcon.places },
  { key: 'home', label: 'Home', icon: HouseIcon, color: theme.palette.purple.color },
  { key: 'work', label: 'Work', icon: BriefcaseIcon, color: theme.palette.sky.color },
  { key: 'friends', label: 'Friends', icon: UsersThreeIcon, color: theme.palette.fuchsia.color },
  {
    key: 'charging',
    label: 'Charger',
    icon: ChargingStationIcon,
    color: theme.palette.amber.color,
  },
  { key: 'workshop', label: 'Workshop', icon: WrenchIcon, color: theme.palette.cyan.color },
  { key: 'coffee', label: 'Coffee', icon: CoffeeIcon, color: theme.palette.orange.color },
  { key: 'food', label: 'Food', icon: ForkKnifeIcon, color: theme.palette.red.color },
  { key: 'bar', label: 'Bar', icon: BeerSteinIcon, color: theme.palette.beige.color },
  { key: 'shop', label: 'Shop', icon: StorefrontIcon, color: theme.palette.blue.color },
  { key: 'school', label: 'School', icon: GraduationCapIcon, color: theme.palette.violet.color },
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
