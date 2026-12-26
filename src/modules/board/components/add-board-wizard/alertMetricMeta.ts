import type { Icon } from 'phosphor-react-native'

import type { AlertPresetMetric } from '@/modules/alerts/lib/alertPresets'
import { telemetry, type TelemetryKey } from '@/modules/board/constants/telemetry'
import { telemetryIcons } from '@/modules/board/constants/telemetryIcons'

const meta = (key: TelemetryKey & keyof typeof telemetryIcons) => ({
  name: telemetry[key].label,
  icon: telemetryIcons[key],
})

export const ALERT_METRIC_META: Record<AlertPresetMetric, { name: string; icon: Icon }> = {
  battery: meta('batteryPercent'),
  'motor-temp': meta('motorTemp'),
  'controller-temp': meta('controllerTemp'),
  speed: meta('speed'),
  duty: meta('duty'),
}
