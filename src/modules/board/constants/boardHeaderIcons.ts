import {
  BluetoothIcon,
  BracketsCurlyIcon,
  ClockIcon,
  EngineIcon,
  LightningIcon,
  LinkIcon,
} from 'phosphor-react-native'

import type { TrioIcons } from '@/components/base/IconTrio'

export const BOARD_LINK_ICONS: TrioIcons = [
  { icon: BluetoothIcon, accent: 'sky' },
  { icon: LinkIcon, accent: 'purple' },
  { icon: LightningIcon, accent: 'green' },
]

export const RAW_BOARD_CONFIG_ICONS: TrioIcons = [
  { icon: ClockIcon, accent: 'purple' },
  { icon: BracketsCurlyIcon, accent: 'sky' },
  { icon: EngineIcon, accent: 'orange' },
]
