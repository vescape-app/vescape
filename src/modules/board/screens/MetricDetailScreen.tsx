import { useMemo } from 'react'
import type { SharedValue } from 'react-native-reanimated'

import { computeAutoRangeFromValues } from '@/components/charts/chartMath'
import { BoardConfigSection } from '@/modules/board/components/BoardConfigSection'
import { ControlDetailLayout } from '@/modules/board/components/ControlDetailLayout'
import { LiveChartStack } from '@/modules/board/components/LiveChartStack'
import { toChartBands, toChartSeries } from '@/modules/board/components/metricDetailData'
import { MetricDetailGauge } from '@/modules/board/components/MetricDetailGauge'
import { MotorConfigSection } from '@/modules/board/components/MotorConfigSection'
import {
  DUTY_CONFIG_ROWS,
  MOTOR_CURRENT_CONFIG_ROWS,
  SPEED_CONFIG_ROWS,
} from '@/modules/board/constants/boardConfigRows'
import {
  BATTERY_CURRENT_MOTOR_CONFIG_ROWS,
  CONTROLLER_TEMP_CONFIG_ROWS,
  DUTY_MOTOR_CONFIG_ROWS,
  MOTOR_CURRENT_MOTOR_CONFIG_ROWS,
  MOTOR_TEMP_CONFIG_ROWS,
  SPEED_MOTOR_CONFIG_ROWS,
} from '@/modules/board/constants/motorConfigRows'
import { telemetry } from '@/modules/board/constants/telemetry'
import {
  liveSelectors,
  useLiveExcludedRanges,
  useLiveMetric,
} from '@/modules/board/hooks/useLiveMetric'
import { liveTelemetryRuntime } from '@/modules/board/lib/liveTelemetryRuntime'
import { useLiveWindowMs } from '@/modules/settings/store/settingsStore'

const CHART_HEIGHT = 120

const live = liveTelemetryRuntime.values

const DETAILS = {
  speed: {
    value: live.speedKmh,
    fixedRange: true,
    boardRows: SPEED_CONFIG_ROWS,
    motorRows: SPEED_MOTOR_CONFIG_ROWS,
  },
  duty: {
    value: live.dutyPercent,
    fixedRange: true,
    boardRows: DUTY_CONFIG_ROWS,
    motorRows: DUTY_MOTOR_CONFIG_ROWS,
  },
  motorTemp: { value: live.motorTemp, motorRows: MOTOR_TEMP_CONFIG_ROWS },
  controllerTemp: { value: live.controllerTemp, motorRows: CONTROLLER_TEMP_CONFIG_ROWS },
  motorCurrent: {
    value: live.motorCurrent,
    ownGauge: true,
    boardRows: MOTOR_CURRENT_CONFIG_ROWS,
    motorRows: MOTOR_CURRENT_MOTOR_CONFIG_ROWS,
  },
  battCurrent: {
    value: live.batteryCurrent,
    ownGauge: true,
    motorRows: BATTERY_CURRENT_MOTOR_CONFIG_ROWS,
  },
} satisfies Record<string, MetricDetail>

interface MetricDetail {
  value: SharedValue<number | null>
  motorRows: typeof SPEED_MOTOR_CONFIG_ROWS
  boardRows?: typeof SPEED_CONFIG_ROWS
  fixedRange?: boolean
  ownGauge?: boolean
}

export function MetricDetailScreen({ metric: key }: { metric: keyof typeof DETAILS }) {
  const metric = telemetry[key]
  const { value, motorRows, boardRows, fixedRange, ownGauge }: MetricDetail = DETAILS[key]
  const samples = useLiveMetric(liveSelectors[metric.liveKey])
  const windowMs = useLiveWindowMs()
  const excludedRanges = useLiveExcludedRanges(...(metric.statKeys ?? []))

  const charts = useMemo(() => {
    const data = toChartSeries(samples, windowMs)
    return [
      {
        key: metric.liveKey,
        metric,
        data,
        range: fixedRange
          ? metric.chartRange
          : computeAutoRangeFromValues(data.vs, { baseline: metric.chartRange }),
        height: CHART_HEIGHT,
        bands: toChartBands(excludedRanges),
      },
    ]
  }, [excludedRanges, fixedRange, metric, samples, windowMs])

  return (
    <ControlDetailLayout
      title={metric.label}
      controlId={metric.controlId}
      unit={metric.unit}
      liveValue={ownGauge ? undefined : value}
      gauge={ownGauge ? <MetricDetailGauge metric={metric} value={value} /> : undefined}
    >
      <LiveChartStack charts={charts} />
      {boardRows ? <BoardConfigSection rows={boardRows} /> : null}
      <MotorConfigSection rows={motorRows} />
    </ControlDetailLayout>
  )
}
