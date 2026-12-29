import { useFormat } from '@/hooks/useFormat'
import { ActivityIndicator, ScrollView, View } from 'react-native'
import type { VescFaultCaptureDetail } from 'vescape-core'

import { Text } from '@/components/base/Text'
import {
  achievedRateHz,
  captureOffsetMs,
  captureSpanMs,
  fmtCaptureOffset,
  samplesAroundIncident,
} from '@/modules/board/lib/vescFaultCapture'
import { theme } from '@/constants/theme'
import { DASH } from '@/helpers/format'
import { createThemedStyles } from '@/hooks/createThemedStyles'

const VISIBLE_SAMPLES = 40

interface VescFaultCaptureSectionProps {
  capture: VescFaultCaptureDetail | null
  loading: boolean
}

export function VescFaultCaptureSection({ capture, loading }: VescFaultCaptureSectionProps) {
  const styles = useStyles()
  const { formatSpeed, speedUnit } = useFormat()
  if (loading) {
    return (
      <View style={styles.state}>
        <ActivityIndicator color={theme.neutral.textMuted} />
      </View>
    )
  }

  if (capture == null || capture.samples.length === 0) {
    return (
      <View style={styles.state}>
        <Text variant="hint" tone="muted">
          No telemetry capture available for this fault.
        </Text>
      </View>
    )
  }

  const samples = capture.samples
  const span = captureSpanMs(samples)
  const rate = achievedRateHz(samples)
  const { shown, omitted } = samplesAroundIncident(samples, VISIBLE_SAMPLES)

  return (
    <View style={styles.container}>
      <View style={styles.stats}>
        <Stat label="Samples" value={String(capture.sampleCount)} />
        <Stat label="Span" value={span == null ? DASH : `${(span / 1000).toFixed(1)}s`} />
        <Stat label="Rate" value={rate == null ? DASH : `${rate.toFixed(1)} Hz`} />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View>
          <View style={[styles.row, styles.headerRow]}>
            {['t', speedUnit, 'duty', 'motor A', 'batt A', 'volts', 'pitch'].map((name, index) => (
              <Text
                key={name}
                variant="caption"
                weight="800"
                tone="muted"
                style={[styles.cell, styles.headerCell, index === 0 && styles.offsetCell]}
              >
                {name}
              </Text>
            ))}
          </View>
          {shown.map((sample) => (
            <View key={sample.capturedAtMs} style={styles.row}>
              <Text variant="caption" tone="muted" style={[styles.cell, styles.offsetCell]}>
                {fmtCaptureOffset(captureOffsetMs(sample, capture))}
              </Text>
              <Cell value={sample.speed == null ? DASH : formatSpeed(sample.speed, 1)} />
              <Cell value={num(sample.dutyCycle, 2)} />
              <Cell value={num(sample.motorCurrent, 1)} />
              <Cell value={num(sample.batteryCurrent, 1)} />
              <Cell value={num(sample.batteryVoltage, 1)} />
              <Cell value={num(sample.pitch, 1)} />
            </View>
          ))}
        </View>
      </ScrollView>

      {omitted > 0 && (
        <Text variant="hint" tone="muted">
          Showing {shown.length} samples before detection · {omitted} more retained.
        </Text>
      )}
    </View>
  )
}

function Cell({ value }: { value: string }) {
  const styles = useStyles()
  return (
    <Text variant="caption" tone="secondary" style={styles.cell}>
      {value}
    </Text>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  const styles = useStyles()
  return (
    <View style={styles.stat}>
      <Text variant="micro" weight="800" tone="muted" style={styles.statLabel}>
        {label}
      </Text>
      <Text variant="body" weight="700">
        {value}
      </Text>
    </View>
  )
}

function num(value: number | null, digits: number): string {
  return value == null ? DASH : value.toFixed(digits)
}

const useStyles = createThemedStyles((t) => ({
  container: { gap: 10 },
  state: { paddingVertical: 8 },
  stats: { flexDirection: 'row', gap: 16 },
  stat: { gap: 2 },
  statLabel: {
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  row: { flexDirection: 'row', paddingVertical: 2 },
  headerRow: { borderBottomWidth: 1, borderBottomColor: t.neutral.border, paddingBottom: 4 },
  cell: {
    fontVariant: ['tabular-nums'],
    width: 62,
    textAlign: 'right',
  },
  offsetCell: { width: 64, textAlign: 'left' },
  headerCell: {
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
}))
