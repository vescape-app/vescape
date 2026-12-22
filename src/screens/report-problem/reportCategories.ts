import {
  BluetoothIcon,
  BugIcon,
  ChatCircleDotsIcon,
  FadersIcon,
  GaugeIcon,
  PathIcon,
  WatchIcon,
  type Icon,
} from 'phosphor-react-native'

import { theme, type ThemeColor } from '@/constants/theme'
import type { ProblemReportCategory } from '@/screens/report-problem/problemReportProtocol'

export type ReportPicker = 'rides' | 'recordings'

export interface ReportCategoryMeta {
  label: string
  hint: string
  icon: Icon
  color: ThemeColor | undefined
  suggested: ReportPicker[]
}

export const REPORT_CATEGORIES: Record<ProblemReportCategory, ReportCategoryMeta> = {
  connection: {
    label: 'Connection',
    hint: "Won't connect, drops out, or reconnects slowly",
    icon: BluetoothIcon,
    color: theme.palette.sky.color,
    suggested: ['recordings'],
  },
  ride_history: {
    label: 'Ride / History',
    hint: 'Recording, ride stats, map, or sync',
    icon: PathIcon,
    color: theme.palette.green.color,
    suggested: ['rides', 'recordings'],
  },
  tune_refloat: {
    label: 'Tune / Refloat',
    hint: 'Refloat settings, Tune Profiles, board config',
    icon: FadersIcon,
    color: theme.palette.purple.color,
    suggested: [],
  },
  watch: {
    label: 'Watch',
    hint: 'Wear OS or Apple Watch companion',
    icon: WatchIcon,
    color: theme.palette.amber.color,
    suggested: [],
  },
  performance: {
    label: 'Performance',
    hint: 'Lag, battery drain, or the phone heating up',
    icon: GaugeIcon,
    color: theme.palette.teal.color,
    suggested: [],
  },
  app_crash: {
    label: 'App / Crash',
    hint: 'Crashes, freezes, or something looks broken',
    icon: BugIcon,
    color: theme.palette.red.color,
    suggested: [],
  },
  other: {
    label: 'Other',
    hint: 'Questions, ideas, anything else',
    icon: ChatCircleDotsIcon,
    color: undefined,
    suggested: [],
  },
}
