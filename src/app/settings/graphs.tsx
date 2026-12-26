import type { ReactNode } from 'react'
import type { TrioIcons } from '@/components/base/IconTrio'
import { PageScrollView } from '@/components/base/PageScrollView'
import { useFocusTarget } from '@/components/base/focusScroll'
import { useResolvedNeutralColors } from '@/hooks/useTheme'
import { useUserPreferences } from '@/hooks/useUserPreferences'
import { presentQuantity, quantityFromBase, quantityInputToBase } from '@/helpers/units'
import { stepDelta } from '@/helpers/numberStep'
import { View, StyleSheet } from 'react-native'
import { Text } from '@/components/base/Text'
import { SafeAreaView } from 'react-native-safe-area-context'
import { ChartLineUpIcon, GaugeIcon, GradientIcon, ThermometerIcon } from 'phosphor-react-native'
import { useShallow } from 'zustand/react/shallow'

import { useSettingsStore } from '@/modules/settings/store/settingsStore'
import { theme, type ThemeColor } from '@/constants/theme'
import type {
  HistoryMetricHotRanges,
  HistoryMetricKey,
  MetricHotRange,
} from '@/modules/history/lib/metricColorScale'
import { telemetry } from '@/modules/board/constants/telemetry'
import { telemetryIcons } from '@/modules/board/constants/telemetryIcons'
import { AccentProvider } from '@/components/controls/accent'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { SettingsRow } from '@/components/settings/SettingsRow'
import { Switch } from '@/components/controls/Switch'
import { Stepper } from '@/components/forms/Stepper'
import { IconHero } from '@/components/settings/IconHero'

const HOT_RANGE_METRICS = [
  { id: 'speed', focusId: 'hot-range-speed', max: 120 },
  { id: 'duty', focusId: 'hot-range-duty', max: 100 },
  { id: 'motorTemp', focusId: 'hot-range-tempMotor', max: 140 },
  { id: 'controllerTemp', focusId: 'hot-range-tempController', max: 140 },
  { id: 'motorCurrent', focusId: 'hot-range-motorCurrent', max: 200 },
  { id: 'battCurrent', focusId: 'hot-range-batteryCurrent', max: 200 },
] as const

const formatValue = (value: number) => String(Number(value.toFixed(1)))

const GRAPHS_ICONS: TrioIcons = [
  { icon: GaugeIcon, accent: 'sky' },
  { icon: ChartLineUpIcon, accent: 'cyan' },
  { icon: ThermometerIcon, accent: 'red' },
]

function HotRangeRow({
  focusId,
  accent,
  children,
}: {
  focusId: string
  accent: ThemeColor
  children: ReactNode
}) {
  const neutral = useResolvedNeutralColors()
  const { targetRef, onLayout, highlighted } = useFocusTarget(focusId)
  return (
    <View
      ref={targetRef}
      onLayout={onLayout}
      collapsable={false}
      style={[styles.hotRangeRow, highlighted && { backgroundColor: neutral.surface }]}
    >
      <AccentProvider accent={accent}>{children}</AccentProvider>
    </View>
  )
}

export default function GraphsSettingsScreen() {
  const preferences = useUserPreferences()
  const { historyMetricGradientsEnabled, historyMetricHotRanges, set } = useSettingsStore(
    useShallow((s) => ({
      historyMetricGradientsEnabled: s.historyMetricGradientsEnabled,
      historyMetricHotRanges: s.historyMetricHotRanges,
      set: s.set,
    })),
  )

  const setHotRange = (metric: HistoryMetricKey, range: MetricHotRange) => {
    const nextRanges: HistoryMetricHotRanges = { ...historyMetricHotRanges, [metric]: range }
    void set('historyMetricHotRanges', nextRanges)
  }

  return (
    <SafeAreaView style={styles.container} edges={[]}>
      <PageScrollView contentContainerStyle={styles.content}>
        <IconHero
          icons={GRAPHS_ICONS}
          description="Hot graph ramps start at Start and reach full warning color at End."
        />
        <SettingsCard>
          <SettingsRow
            focusId="graph-hot-gradients"
            icon={GradientIcon}
            iconColor={theme.settingsIcon.graphs}
            label="Graph hot gradients"
            hint="Color live, history, and map graphs by metric value"
            right={
              <Switch
                value={historyMetricGradientsEnabled}
                onValueChange={(v) => void set('historyMetricGradientsEnabled', v)}
              />
            }
          />
          {HOT_RANGE_METRICS.map(({ id, focusId, max }) => {
            const metric = telemetry[id]
            const { historyKey, hotRange, label, color, quantity } = metric
            const MetricIcon = telemetryIcons[id]
            const range = historyMetricHotRanges[historyKey] ?? hotRange
            const { unit } = presentQuantity(metric, preferences)
            const display = (value: number) => quantityFromBase(value, quantity, preferences)

            return (
              <HotRangeRow key={id} focusId={focusId} accent={color}>
                <View style={styles.hotRangeBody}>
                  <MetricIcon size={20} color={color} weight="duotone" />
                  <Text style={styles.hotRangeName}>{label}</Text>
                  <Text style={styles.hotRangeHint}>
                    Default: {formatValue(display(hotRange.start))}-
                    {formatValue(display(hotRange.end))} {unit}
                  </Text>
                </View>
                {(['start', 'end'] as const).map((edge) => (
                  <View key={edge} style={styles.hotRangeControl}>
                    <Text style={styles.hotRangeLabel}>{edge === 'start' ? 'Start' : 'End'}</Text>
                    <Stepper
                      value={display(range[edge])}
                      formatValue={formatValue}
                      step={quantity ? stepDelta : 1}
                      unit={unit}
                      min={display(0)}
                      max={display(max)}
                      onChange={(nextValue) => {
                        const next = quantityInputToBase(
                          nextValue,
                          range[edge],
                          quantity,
                          preferences,
                          0,
                          max,
                        )
                        if (next !== range[edge])
                          setHotRange(historyKey, { ...range, [edge]: next })
                      }}
                    />
                  </View>
                ))}
              </HotRangeRow>
            )
          })}
        </SettingsCard>
      </PageScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.neutral.bg,
  },
  content: {
    padding: 16,
    gap: 8,
  },
  sectionHint: {
    color: theme.neutral.textDim,
    fontSize: 12,
    marginTop: -4,
    marginBottom: 4,
    marginLeft: 4,
  },
  hotRangeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  hotRangeBody: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  hotRangeName: {
    color: theme.neutral.textPrimary,
    fontSize: 15,
    fontWeight: '600',
  },
  hotRangeHint: {
    color: theme.neutral.textMuted,
    fontSize: 12,
  },
  hotRangeControl: {
    width: 96,
    gap: 6,
  },
  hotRangeLabel: {
    color: theme.neutral.textMuted,
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
  },
})
