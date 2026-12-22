import { BatteryVerticalHighIcon, BluetoothIcon, DeviceMobileIcon } from 'phosphor-react-native'

import type { TrioIcons } from '@/components/base/IconTrio'

export const BATTERY_ICONS: TrioIcons = [
  { icon: BluetoothIcon, accent: 'sky' },
  { icon: BatteryVerticalHighIcon, accent: 'green' },
  { icon: DeviceMobileIcon, accent: 'purple' },
]
