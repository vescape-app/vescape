import { useUserPreferences } from '@/hooks/useUserPreferences'
import { use, useMemo } from 'react'
import { StyleSheet, View } from 'react-native'
import type { SharedValue } from 'react-native-reanimated'

import { ChartGestureHint } from '@/components/charts/ChartGestureHint'
import { ChartLoadingOverlay } from '@/components/charts/ChartLoadingOverlay'
import { ChartStack } from '@/components/charts/line/ChartStack'
import { FocusedSeriesHeader } from '@/modules/board/components/FocusedSeriesHeader'
import {
  buildMetricChart,
  type MetricChartInput,
} from '@/modules/board/components/metricDetailData'
import { MetricDetailAlertContext } from '@/modules/board/components/metricDetailAlertContext'
import { FOCUS_DEFER_MS } from '@/modules/board/hooks/useLiveMetric'
import { useBleStore } from '@/modules/board/store/bleStore'
import { useDeferredMount } from '@/hooks/useDeferredMount'

interface LiveChartStackProps {
  charts: MetricChartInput[]
  scrubTimeMs?: SharedValue<number | null>
}

export function LiveChartStack({ charts, scrubTimeMs }: LiveChartStackProps) {
  const preferences = useUserPreferences()
  const alerts = use(MetricDetailAlertContext)
  const ready = useDeferredMount(FOCUS_DEFER_MS)
  const connected = useBleStore((s) => s.status === 'connected')
  const hasPoints = charts.some(
    (chart) => chart.data.ts.length > 0 || !!chart.secondary?.data.ts.length,
  )
  const loading = connected && (!ready || !hasPoints)

  const dataKey = charts.map((chart) => chart.key).join('|')

  const labelled = charts.length > 1

  const specs = useMemo(
    () =>
      charts.map((chart) => {
        const spec = buildMetricChart(chart, preferences)
        return {
          ...spec,
          label: labelled ? spec.label : undefined,
          thresholds:
            alerts && chart.metric.controlId === alerts.controlId
              ? alerts.thresholds
              : spec.thresholds,
        }
      }),
    [alerts, charts, labelled, preferences],
  )

  return (
    <View style={styles.container}>
      <FocusedSeriesHeader />
      <ChartStack
        charts={specs}
        dataKey={dataKey}
        timeMode="relative"
        follow
        showHead
        scrubTimeMs={scrubTimeMs}
      />
      <ChartGestureHint />
      {loading ? <ChartLoadingOverlay /> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    gap: 12,
  },
})
