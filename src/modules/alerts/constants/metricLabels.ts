import { telemetry, type TelemetryMetricConfig } from '@/modules/board/constants/telemetry'
import type { AlertPresetMetric } from '@/modules/alerts/lib/alertPresets'

export const ALERT_METRIC_TELEMETRY: Record<AlertPresetMetric, TelemetryMetricConfig> = {
  battery: telemetry.batteryPercent,
  speed: telemetry.speed,
  duty: telemetry.duty,
  'motor-temp': telemetry.motorTemp,
  'controller-temp': telemetry.controllerTemp,
}

export const ALERT_PRESET_METRIC_UNITS = Object.fromEntries(
  Object.entries(ALERT_METRIC_TELEMETRY).map(([metric, { unit }]) => [metric, unit]),
) as Record<AlertPresetMetric, string>
