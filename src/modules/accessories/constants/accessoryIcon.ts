import {
  ArrowsVerticalIcon,
  CircuitryIcon,
  LightbulbFilamentIcon,
  type Icon,
} from 'phosphor-react-native'

import type { TrioIcons } from '@/components/base/IconTrio'

export const AccessoryIcon: Icon = CircuitryIcon

export const ACCESSORY_ICONS: TrioIcons = [
  { icon: ArrowsVerticalIcon, accent: 'sky' },
  { icon: AccessoryIcon, accent: 'teal' },
  { icon: LightbulbFilamentIcon, accent: 'red' },
]
