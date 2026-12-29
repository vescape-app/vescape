import { View } from 'react-native'

import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { theme } from '@/constants/theme'
import { presentQuantity } from '@/helpers/units'
import { useUserPreferences } from '@/hooks/useUserPreferences'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import {
  OPTIONAL_CHART_METRICS,
  type ChartMetricDef,
  type ChartToggleMetric,
} from '@/modules/history/components/historyChartMetrics'

interface HistoryMetricTabsProps {
  activeCharts: ReadonlySet<ChartToggleMetric>
  onToggle: (metric: ChartToggleMetric) => void
  metrics?: readonly ChartMetricDef[]
  columns?: number
}

export function HistoryMetricTabs({
  activeCharts,
  onToggle,
  metrics = OPTIONAL_CHART_METRICS,
  columns,
}: HistoryMetricTabsProps) {
  const styles = useStyles()
  const preferences = useUserPreferences()
  const perRow = columns ?? metrics.length
  const wrapped = perRow < metrics.length
  return (
    <View style={[styles.metricTabs, wrapped && styles.metricTabsWrapped]}>
      {metrics.map((metric, index) => {
        const active = activeCharts.has(metric.key)
        const lastInRow = index % perRow === perRow - 1
        const firstRow = index < perRow
        const lines =
          metric.quantity === 'temperature'
            ? [`${metric.shortLabel} ${presentQuantity(metric, preferences).unit}`]
            : metric.shortLabel.split(/ (.*)/, 2)
        return (
          <Touchable
            key={metric.key}
            testID={`history-metric-tab-${metric.key}`}
            selected={active}
            style={[
              styles.metricTab,
              wrapped ? { width: `${100 / perRow}%` } : styles.metricTabFlex,
              !lastInRow && index < metrics.length - 1 && styles.metricTabDivider,
              !firstRow && styles.metricTabRowDivider,
              active && styles.metricTabActive,
            ]}
            onPress={() => onToggle(metric.key)}
          >
            <View
              style={[
                styles.metricTabLine,
                { backgroundColor: active ? metric.color : theme.control.textMuted },
              ]}
            />
            <View style={styles.metricTabTextStack}>
              {lines.map((line) => (
                <Text
                  key={line}
                  variant="micro"
                  weight="700"
                  style={[styles.metricTabText, active && styles.metricTabTextActive]}
                  numberOfLines={1}
                  ellipsizeMode="tail"
                >
                  {line}
                </Text>
              ))}
            </View>
          </Touchable>
        )
      })}
    </View>
  )
}

const useStyles = createThemedStyles((t) => ({
  metricTabs: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    borderRadius: 999,
    borderWidth: 1,
    borderColor: t.control.border,
    backgroundColor: t.control.background,
    overflow: 'hidden',
  },
  metricTabsWrapped: {
    borderRadius: 14,
  },
  metricTabFlex: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
  },
  metricTab: {
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.control.background,
    paddingHorizontal: 8,
    paddingTop: 10,
    paddingBottom: 10,
  },
  metricTabDivider: {
    borderRightWidth: 1,
    borderRightColor: t.control.divider,
  },
  metricTabRowDivider: {
    borderTopWidth: 1,
    borderTopColor: t.control.divider,
  },
  metricTabActive: {
    backgroundColor: t.neutral.surface,
  },
  metricTabLine: {
    width: '60%',
    height: 3,
    borderRadius: 2,
    marginBottom: 6,
  },
  metricTabTextStack: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1,
  },
  metricTabText: { color: t.control.textMuted, width: '100%', textAlign: 'center', lineHeight: 12 },
  metricTabTextActive: {
    color: t.neutral.textPrimary,
  },
}))
