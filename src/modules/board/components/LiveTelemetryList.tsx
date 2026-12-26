import { StyleSheet, View } from 'react-native'
import { router, type Href } from 'expo-router'

import { useState, type ReactNode } from 'react'
import { useAnimatedReaction } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { GearSixIcon, PulseIcon } from 'phosphor-react-native'

import { IconButton } from '@/components/base/IconButton'
import { SectionHeader } from '@/components/base/SectionHeader'
import { theme } from '@/constants/theme'

import { LiveMetricCard, type LiveMetricLine } from '@/modules/board/components/LiveMetricCard'
import { telemetry } from '@/modules/board/constants/telemetry'
import { liveTelemetryRuntime } from '@/modules/board/lib/liveTelemetryRuntime'
import { useLiveSeriesGroup, useLiveSeriesMetrics } from '@/modules/board/hooks/useLiveMetric'
import { formatLiveTelemetryDetail } from '@/modules/board/lib/focusedSeriesHeader'
import { useLiveWindowMs, useSettingsStore } from '@/modules/settings/store/settingsStore'
import { routes } from '@/navigation/routes'

interface ListCard {
  lines: (Pick<LiveMetricLine, 'title' | 'metric' | 'value'> & { route?: Href })[]
  route?: Href
  testID: string
  peaks?: 'max' | 'range'
}

const live = liveTelemetryRuntime.values

const CARDS: ListCard[] = [
  {
    lines: [{ metric: telemetry.speed, value: live.speedKmh }],
    route: routes.controlSpeed,
    testID: 'telemetry-list-speed',
    peaks: 'max',
  },
  {
    lines: [{ metric: telemetry.duty, value: live.dutyPercent }],
    route: routes.controlDuty,
    testID: 'telemetry-list-duty',
    peaks: 'max',
  },
  {
    lines: [
      { metric: telemetry.motorTemp, value: live.motorTemp, route: routes.controlMotorTemp },
      {
        title: 'Ctrl temp',
        metric: telemetry.controllerTemp,
        value: live.controllerTemp,
        route: routes.controlControllerTemp,
      },
    ],
    testID: 'telemetry-list-temps',
    peaks: 'max',
  },
  {
    lines: [{ metric: telemetry.motorCurrent, value: live.motorCurrent }],
    route: routes.controlMotorCurrent,
    testID: 'telemetry-list-motor-current',
    peaks: 'range',
  },
  {
    lines: [{ metric: telemetry.battCurrent, value: live.batteryCurrent }],
    route: routes.controlBatteryCurrent,
    testID: 'telemetry-list-battery-current',
    peaks: 'range',
  },
  {
    lines: [
      {
        title: telemetry.battVoltage.shortLabel,
        metric: telemetry.battVoltage,
        value: live.batteryVoltage,
      },
    ],
    route: routes.controlBattery,
    testID: 'telemetry-list-battery',
  },
  {
    lines: [
      { metric: telemetry.footpadAdc1, value: live.adc1 },
      { metric: telemetry.footpadAdc2, value: live.adc2 },
    ],
    route: routes.controlFootpad,
    testID: 'telemetry-list-footpad',
  },
  {
    lines: [
      { metric: telemetry.pitch, value: live.pitch },
      { metric: telemetry.roll, value: live.roll },
    ],
    route: routes.controlImu,
    testID: 'telemetry-list-imu',
  },
]

const SERIES_KEYS = CARDS.flatMap((card) => card.lines.map((line) => line.metric.liveKey))

interface LiveTelemetryListProps {
  headerStart?: ReactNode
}

export function LiveTelemetryList({ headerStart }: LiveTelemetryListProps) {
  useLiveSeriesMetrics(SERIES_KEYS)
  const series = useLiveSeriesGroup(SERIES_KEYS)
  const windowMs = useLiveWindowMs()
  const configuredMinutes = useSettingsStore((s) => s.liveHistoryLimit)
  const rateHz = useRoundedPacketRate()
  let spanMs = 0
  for (const points of Object.values(series)) {
    if (points.length > 1) spanMs = Math.max(spanMs, points[points.length - 1].ts - points[0].ts)
  }
  return (
    <View style={styles.list}>
      <View style={styles.header}>
        <SectionHeader
          icon={PulseIcon}
          color={theme.palette.blue.color}
          title="Live telemetry"
          description={formatLiveTelemetryDetail(spanMs, configuredMinutes, rateHz)}
          align="center"
        />
        {headerStart ? <View style={styles.headerStart}>{headerStart}</View> : null}
        <IconButton
          icon={GearSixIcon}
          onPress={() => router.push(routes.settingsLiveTelemetry)}
          style={styles.settings}
          accessibilityLabel="Live telemetry settings"
          testID="telemetry-list-settings"
        />
      </View>
      <View style={styles.cards}>
        {CARDS.map((card) => (
          <LiveMetricCard
            key={card.testID}
            lines={card.lines.map(({ route, ...line }) => ({
              ...line,
              points: series[line.metric.liveKey],
              onPress: route ? () => router.push(route) : undefined,
            }))}
            windowMs={windowMs}
            peaks={card.peaks}
            onPress={() => card.route && router.push(card.route)}
            testID={card.testID}
          />
        ))}
      </View>
    </View>
  )
}

function useRoundedPacketRate(): number | null {
  const [rate, setRate] = useState<number | null>(null)
  useAnimatedReaction(
    () => {
      const v = live.pullRateHz.value
      return v == null || v <= 0 ? null : Math.round(v)
    },
    (next, previous) => {
      if (next !== previous) scheduleOnRN(setRate, next)
    },
  )
  return rate
}

const styles = StyleSheet.create({
  list: {
    width: '100%',
  },
  header: {
    paddingHorizontal: 16,
    paddingBottom: 16,
  },
  cards: {
    paddingHorizontal: 12,
    gap: 8,
  },
  headerStart: {
    position: 'absolute',
    top: 0,
    left: 16,
  },
  settings: {
    position: 'absolute',
    top: 0,
    right: 16,
  },
})
