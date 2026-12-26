import {
  BatteryChargingIcon,
  BatteryMediumIcon,
  CpuIcon,
  GaugeIcon,
  LightningIcon,
  ThermometerIcon,
  WaveSineIcon,
  type Icon,
} from 'phosphor-react-native'

import type { TelemetryKey } from '@/modules/board/constants/telemetry'

export const telemetryIcons = {
  speed: GaugeIcon,
  duty: LightningIcon,
  motorCurrent: WaveSineIcon,
  battCurrent: BatteryChargingIcon,
  batteryPercent: BatteryMediumIcon,
  motorTemp: ThermometerIcon,
  controllerTemp: CpuIcon,
} satisfies Partial<Record<TelemetryKey, Icon>>
