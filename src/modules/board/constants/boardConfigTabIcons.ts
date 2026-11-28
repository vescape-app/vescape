import {
  BatteryHighIcon,
  BellRingingIcon,
  ClockIcon,
  CompassIcon,
  CpuIcon,
  EngineIcon,
  FadersIcon,
  FootprintsIcon,
  GaugeIcon,
  GearSixIcon,
  JoystickIcon,
  LightbulbIcon,
  MountainsIcon,
  PlayIcon,
  PowerIcon,
  RulerIcon,
  SlidersHorizontalIcon,
  SpeedometerIcon,
  StarIcon,
  StopIcon,
  ThermometerIcon,
  VibrateIcon,
  type Icon,
} from 'phosphor-react-native'

import type { ActiveTheme } from '@/components/controls/pillSelectorShared'
import { theme } from '@/constants/theme'

const BOARD_CONFIG_TAB_ICONS: Record<string, Icon> = {
  quick: StarIcon,
  recent: ClockIcon,
  startup: PlayIcon,
  stop: StopIcon,
  'start-stop': PowerIcon,
  'pushback-alerts': BellRingingIcon,
  'haptic-feedback': VibrateIcon,
  haptic: VibrateIcon,
  remote: JoystickIcon,
  leds: LightbulbIcon,
  specs: RulerIcon,
  bms: BatteryHighIcon,
  battery: BatteryHighIcon,
  motor: EngineIcon,
  tune: SlidersHorizontalIcon,
  atr: MountainsIcon,
  'tune-modifiers': FadersIcon,
  footpad: FootprintsIcon,
  imu: CompassIcon,
  speed: SpeedometerIcon,
  duty: GaugeIcon,
  temp: ThermometerIcon,
  meta: CpuIcon,
  internal: CpuIcon,
  other: GearSixIcon,
}

const NEUTRAL_TAB_COLOR: ActiveTheme = {
  color: theme.neutral.textPrimary,
  bg: theme.neutral.surface,
  border: theme.neutral.border,
}

const BOARD_CONFIG_TAB_COLORS: Record<string, ActiveTheme> = {
  quick: theme.palette.mint,
  recent: theme.palette.purple,
  motor: NEUTRAL_TAB_COLOR,
  internal: NEUTRAL_TAB_COLOR,
  meta: NEUTRAL_TAB_COLOR,
}

export function boardConfigTabIcon(tabId: string): Icon {
  return BOARD_CONFIG_TAB_ICONS[tabId] ?? GearSixIcon
}

export function boardConfigTabColor(tabId: string): ActiveTheme {
  return BOARD_CONFIG_TAB_COLORS[tabId] ?? theme.palette.sky
}
