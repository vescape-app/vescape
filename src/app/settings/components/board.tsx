import { PageScrollView } from '@/components/base/PageScrollView'
import { StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useEffect, useState } from 'react'
import { useSharedValue } from 'react-native-reanimated'
import { CloudCheckIcon, DownloadSimpleIcon, PackageIcon, PlugIcon } from 'phosphor-react-native'

import { Text } from '@/components/base/Text'
import { IconHero } from '@/components/settings/IconHero'
import { DeviceRow } from '@/components/base/DeviceRow'
import { StepTimeline, type StepState, type TimelineStep } from '@/components/base/StepTimeline'
import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { BoardConfigSection } from '@/modules/board/components/BoardConfigSection'
import { BoardWarningRow } from '@/modules/board/components/BoardWarningRow'
import { VescFaultRow } from '@/modules/board/components/VescFaultRow'
import { VescFaultCaptureSection } from '@/modules/board/components/VescFaultCaptureSection'
import { LiveMetricCard } from '@/modules/board/components/LiveMetricCard'
import { RimTempArc } from '@/modules/board/components/RimTempArc'
import { presentTelemetryMetric, telemetry } from '@/modules/board/constants/telemetry'
import { FOOTPAD_CONFIG_ROWS, STATE_CONFIG_ROWS } from '@/modules/board/constants/boardConfigRows'
import { MOTOR_TEMP_CONFIG_ROWS } from '@/modules/board/constants/motorConfigRows'
import { ChipRow, ToggleRow } from '@/components/dev/ShowcaseControls'
import { RemoteTiltPadShowcase } from '@/screens/showcase/board/RemoteTiltPadShowcase'
import { BoardPillShowcase } from '@/screens/showcase/board/BoardPillShowcase'
import { BoardSelectorSheetShowcase } from '@/screens/showcase/board/BoardSelectorSheetShowcase'
import { OdometerCounterShowcase } from '@/screens/showcase/board/OdometerCounterShowcase'
import { BoardAttitudeIndicatorShowcase } from '@/screens/showcase/board/BoardAttitudeIndicatorShowcase'
import { BoardConfigChangeNoticeShowcase } from '@/screens/showcase/board/BoardConfigChangeNoticeShowcase'
import { BoardConfigPendingBarShowcase } from '@/screens/showcase/board/BoardConfigPendingBarShowcase'
import { BoardConfigRouteShowcase } from '@/screens/showcase/board/BoardConfigRouteShowcase'
import { BoardConfigEditorShowcase } from '@/screens/showcase/board/BoardConfigEditorShowcase'
import { ImuAttitudeDialShowcase } from '@/screens/showcase/board/ImuAttitudeDialShowcase'
import { FootpadIndicatorShowcase } from '@/screens/showcase/board/FootpadIndicatorShowcase'
import { GpsStatusPillShowcase } from '@/screens/showcase/board/GpsStatusPillShowcase'
import { theme } from '@/constants/theme'
import { SHOWCASE_ICONS } from '@/screens/showcase/showcaseIcons'

function DeviceRowShowcase() {
  const [rssi, setRssi] = useState('-65')

  return (
    <ShowcaseCard
      name="DeviceRow"
      controls={
        <ChipRow label="rssi" options={['-45', '-65', '-80']} selected={rssi} onSelect={setRssi} />
      }
    >
      <DeviceRow
        id="AA:BB:CC:DD:EE:FF"
        name="VESC Onewheel"
        rssi={Number(rssi)}
        onPress={() => {}}
      />
    </ShowcaseCard>
  )
}

const TIMELINE_ICONS = [PlugIcon, DownloadSimpleIcon, PackageIcon, CloudCheckIcon]
const TIMELINE_LABELS = ['Connect', 'Download', 'Install', 'Verify']
const TIMELINE_CAPTIONS = [
  'Opening the connection',
  'Fetching the payload',
  'Writing files to disk',
  'Checking the signature',
]

function buildDemoSteps(reach: number, failed: boolean, content: boolean): TimelineStep[] {
  return TIMELINE_LABELS.map((label, i): TimelineStep => {
    let state: StepState = i < reach ? 'done' : i === reach ? 'active' : 'pending'
    if (failed && i === reach) state = 'failed'
    else if (failed && i > reach) state = 'absent'
    return {
      key: label,
      icon: TIMELINE_ICONS[i],
      label,
      caption: state === 'done' ? 'Done' : TIMELINE_CAPTIONS[i],
      content:
        content && state === 'done' && i === 0 ? (
          <View style={styles.timelineContentDemo}>
            <Text style={styles.timelineContentDemoText}>Inline step content</Text>
          </View>
        ) : undefined,
      state,
    }
  })
}

function StepTimelineShowcase() {
  const [reach, setReach] = useState('2')
  const [failed, setFailed] = useState(false)
  const [content, setContent] = useState(false)

  return (
    <ShowcaseCard
      name="StepTimeline"
      controls={
        <>
          <ChipRow
            label="reach"
            options={['0', '1', '2', '3', '4']}
            selected={reach}
            onSelect={setReach}
          />
          <ToggleRow label="failed" value={failed} onToggle={setFailed} />
          <ToggleRow label="content" value={content} onToggle={setContent} />
        </>
      }
    >
      <StepTimeline steps={buildDemoSteps(Number(reach), failed, content)} />
    </ShowcaseCard>
  )
}

function BoardWarningRowShowcase() {
  const [now] = useState(() => Date.now())
  const [dismissedKinds, setDismissedKinds] = useState<string[]>([])
  const warnings = [
    {
      boardId: 'demo',
      kind: 'cell-spread',
      severity: 'critical' as const,
      firstDetectedAtMs: now - 3 * 60 * 60 * 1000,
      lastDetectedAtMs: now - 90 * 1000,
      payloadJson: '{"peakSpread":0.27,"worstGroup":4,"balancing":true}',
    },
    {
      boardId: 'demo',
      kind: 'duty-pushback-high',
      severity: 'warn' as const,
      firstDetectedAtMs: now - 20 * 1000,
      lastDetectedAtMs: now - 20 * 1000,
      payloadJson: '{"param":"tiltback_duty","value":0.9,"bound":0.85}',
    },
  ]
  return (
    <ShowcaseCard
      name="BoardWarningRow"
      controls={
        <ToggleRow
          label="dismissed"
          value={dismissedKinds.length > 0}
          onToggle={(next) => setDismissedKinds(next ? ['cell-spread', 'duty-pushback-high'] : [])}
        />
      }
    >
      <View style={{ gap: 10 }}>
        {warnings.map((warning) => (
          <BoardWarningRow
            key={warning.kind}
            warning={warning}
            dismissed={dismissedKinds.includes(warning.kind)}
            onSetDismissed={(kind, value) =>
              setDismissedKinds((prev) =>
                value ? [...prev, kind] : prev.filter((k) => k !== kind),
              )
            }
          />
        ))}
      </View>
    </ShowcaseCard>
  )
}

function VescFaultRowShowcase() {
  const [now] = useState(() => Date.now())
  const [dismissedIds, setDismissedIds] = useState<string[]>([])
  const faults = [
    {
      id: 'active',
      boardId: 'demo',
      code: 2,
      occurredAtMs: now - 45 * 1000,
      lastObservedAtMs: now - 1000,
      clearedAtMs: null,
    },
    {
      id: 'cleared',
      boardId: 'demo',
      code: 4,
      occurredAtMs: now - 26 * 60 * 60 * 1000,
      lastObservedAtMs: now - 26 * 60 * 60 * 1000 + 2000,
      clearedAtMs: now - 26 * 60 * 60 * 1000 + 2000,
    },
    {
      id: 'unknown',
      boardId: 'demo',
      code: 247,
      occurredAtMs: now - 3 * 60 * 60 * 1000,
      lastObservedAtMs: now - 3 * 60 * 60 * 1000 + 4000,
      clearedAtMs: now - 3 * 60 * 60 * 1000 + 4000,
    },
  ]
  return (
    <ShowcaseCard
      name="VescFaultRow"
      controls={
        <ToggleRow
          label="dismissed"
          value={dismissedIds.length > 0}
          onToggle={(next) => setDismissedIds(next ? faults.map((f) => f.id) : [])}
        />
      }
    >
      <View style={{ gap: 10 }}>
        {faults.map((fault) => (
          <VescFaultRow
            key={fault.id}
            fault={{ ...fault, dismissed: dismissedIds.includes(fault.id) }}
            onSetDismissed={(id, value) =>
              setDismissedIds((prev) => (value ? [...prev, id] : prev.filter((k) => k !== id)))
            }
          />
        ))}
      </View>
    </ShowcaseCard>
  )
}

function buildCaptureSamples(openedAtMs: number) {
  let t = openedAtMs - 5_000
  const samples = []
  while (t <= openedAtMs) {
    const offset = (t - openedAtMs) / 1000
    samples.push({
      capturedAtMs: Math.round(t),
      speed: Math.max(0, 24 - Math.abs(offset) * 2),
      dutyCycle: Math.min(0.98, 0.42 + Math.max(0, -offset) * 0.09),
      erpm: 4200,
      batteryVoltage: 58.4 - Math.max(0, -offset) * 0.7,
      batteryCurrent: 18 + Math.max(0, -offset) * 6,
      motorCurrent: 41 + Math.max(0, -offset) * 9,
      tempMosfet: 48.2,
      tempMotor: 61.5,
      pitch: -3.4 - offset,
      roll: 1.2,
      balancePitch: -2.9,
      adc1: 3.1,
      adc2: 0.1,
      state: 4,
    })
    t += 33
  }
  return samples
}

function VescFaultCaptureSectionShowcase() {
  const [now] = useState(() => Date.now())
  const [state, setState] = useState('captured')
  const samples = buildCaptureSamples(now - 60_000)
  const capture = {
    occurrenceId: 'occ',
    boardId: 'demo',
    startedAtMs: now - 65_000,
    openedAtMs: now - 60_000,
    sampleCount: samples.length,
    samples: state === 'empty' ? [] : samples,
  }

  return (
    <ShowcaseCard
      name="VescFaultCaptureSection"
      controls={
        <ChipRow
          label="state"
          options={['captured', 'empty', 'loading']}
          selected={state}
          onSelect={setState}
        />
      }
    >
      <VescFaultCaptureSection
        capture={state === 'loading' ? null : capture}
        loading={state === 'loading'}
      />
    </ShowcaseCard>
  )
}

function RimTempArcShowcase() {
  const [temp, setTemp] = useState('45')
  const [radius, setRadius] = useState('72')
  const motorTemp = useSharedValue<number | null>(null)
  const controllerTemp = useSharedValue<number | null>(null)

  useEffect(() => {
    motorTemp.value = temp === 'none' ? null : Number(temp)
    controllerTemp.value = temp === 'none' ? null : Number(temp) * 0.6
  }, [controllerTemp, motorTemp, temp])

  return (
    <ShowcaseCard
      name="RimTempArc"
      controls={
        <>
          <ChipRow
            label="motor temp"
            options={['none', '5', '30', '45', '65', '90']}
            selected={temp}
            onSelect={setTemp}
          />
          <ChipRow label="radius" options={['72', '60']} selected={radius} onSelect={setRadius} />
        </>
      }
    >
      <View style={styles.rimArcRow}>
        <RimTempArc
          side="left"
          label="Motor"
          metric={telemetry.motorTemp}
          value={motorTemp}
          radius={Number(radius)}
        />
        <RimTempArc
          side="right"
          label="Ctrl"
          metric={telemetry.controllerTemp}
          value={controllerTemp}
          radius={Number(radius)}
        />
      </View>
    </ShowcaseCard>
  )
}

const ROW_WINDOW_MS = 5 * 60_000

function demoSeries(spanMs: number, base: number, swing: number, phase = 0) {
  const now = Date.now()
  return Array.from({ length: Math.floor(spanMs / 5000) }, (_, i) => ({
    ts: now - spanMs + i * 5000,
    value: base + swing * Math.sin(i / 4 + phase),
  }))
}

function LiveMetricCardShowcase() {
  const [kind, setKind] = useState('single')
  const [history, setHistory] = useState('full')
  const spanMs = history === 'full' ? ROW_WINDOW_MS : history === 'short' ? 40_000 : 0
  const first = useSharedValue<number | null>(null)
  const second = useSharedValue<number | null>(null)

  const split = kind === 'split'
  const series =
    kind === 'single'
      ? [
          {
            title: 'Motor current',
            metric: telemetry.motorCurrent,
            value: first,
            points: demoSeries(spanMs, 20, 15),
          },
        ]
      : split
        ? [
            {
              title: 'Motor temp',
              metric: telemetry.motorTemp,
              value: first,
              points: demoSeries(spanMs, 62, 6),
            },
            {
              title: 'Ctrl temp',
              metric: telemetry.controllerTemp,
              value: second,
              points: demoSeries(spanMs, 38, 3, 1.5),
            },
          ]
        : [
            {
              title: 'Pitch',
              metric: telemetry.pitch,
              value: first,
              points: demoSeries(spanMs, 1, 4),
            },
            {
              title: 'Roll',
              metric: telemetry.roll,
              value: second,
              points: demoSeries(spanMs, -1, 3, 1.5),
            },
          ]
  const lines = series.map((line) => ({
    ...line,
    metric: presentTelemetryMetric(line.metric, 'km'),
    onPress: split ? () => {} : undefined,
  }))

  useEffect(() => {
    first.value = series[0].points.at(-1)?.value ?? null
    second.value = series[1]?.points.at(-1)?.value ?? null
  })

  return (
    <ShowcaseCard
      name="LiveMetricCard"
      controls={
        <>
          <ChipRow
            label="lines"
            options={['single', 'pair', 'split']}
            selected={kind}
            onSelect={setKind}
          />
          <ChipRow
            label="history"
            options={['full', 'short', 'none']}
            selected={history}
            onSelect={setHistory}
          />
        </>
      }
    >
      <LiveMetricCard
        lines={lines}
        peaks={kind === 'single' ? 'range' : split ? 'max' : undefined}
        windowMs={ROW_WINDOW_MS}
        onPress={() => {}}
      />
    </ShowcaseCard>
  )
}

const CONFIG_SECTION_VALUES = {
  freshness: 'fresh',
  values: { l_temp_motor_start: 80, l_temp_motor_end: 90 },
} as const

function BoardConfigSectionShowcase() {
  const [state, setState] = useState('fresh')
  const [variant, setVariant] = useState<'plain' | 'card'>('plain')
  const [showFreshness, setShowFreshness] = useState(true)
  const [showDescriptions, setShowDescriptions] = useState(true)

  return (
    <ShowcaseCard
      name="BoardConfigSection"
      controls={
        <>
          <ChipRow
            label="variant"
            options={['plain', 'card']}
            selected={variant}
            onSelect={(next) => setVariant(next as 'plain' | 'card')}
          />
          <ChipRow
            label="state"
            options={['fresh', 'last known', 'empty']}
            selected={state}
            onSelect={setState}
          />
          <ToggleRow label="show freshness" value={showFreshness} onToggle={setShowFreshness} />
          <ToggleRow
            label="show descriptions"
            value={showDescriptions}
            onToggle={setShowDescriptions}
          />
        </>
      }
    >
      <BoardConfigSection
        variant={variant}
        showFreshness={showFreshness}
        title="Motor config"
        rows={MOTOR_TEMP_CONFIG_ROWS}
        values={
          state === 'empty'
            ? null
            : { ...CONFIG_SECTION_VALUES, freshness: state === 'fresh' ? 'fresh' : 'last-known' }
        }
        empty="No motor config read from this board yet. Connect it to read its cutoffs."
      />
      <BoardConfigSection
        variant={variant}
        title="Footpad and dismount"
        showDescriptions={showDescriptions}
        showFreshness={false}
        rows={FOOTPAD_CONFIG_ROWS.filter((row) =>
          ['fault_is_dual_switch', 'fault_delay_switch_full', 'enable_quickstop'].includes(row.id),
        )}
        values={{
          freshness: 'fresh',
          values: { fault_is_dual_switch: 1, fault_delay_switch_full: 600, enable_quickstop: 0 },
        }}
      />
      <BoardConfigSection
        variant={variant}
        title="Startup"
        showDescriptions={showDescriptions}
        showFreshness={false}
        rows={STATE_CONFIG_ROWS.filter((row) =>
          ['startup_simplestart_enabled', 'startup_pushstart_enabled'].includes(row.id),
        )}
        values={{
          freshness: 'fresh',
          values: { startup_simplestart_enabled: 1, startup_pushstart_enabled: 0 },
        }}
      />
    </ShowcaseCard>
  )
}

export default function BoardComponentsPage() {
  return (
    <SafeAreaView style={styles.container} edges={[]}>
      <PageScrollView contentContainerStyle={styles.content}>
        <IconHero
          icons={SHOWCASE_ICONS.board}
          description="Board pill states, warning and fault rows, telemetry captures, and connection components."
        />
        <BoardAttitudeIndicatorShowcase />
        <ImuAttitudeDialShowcase />
        <RemoteTiltPadShowcase />
        <BoardPillShowcase />
        <BoardSelectorSheetShowcase />
        <OdometerCounterShowcase />
        <GpsStatusPillShowcase />
        <DeviceRowShowcase />
        <StepTimelineShowcase />
        <BoardWarningRowShowcase />
        <VescFaultRowShowcase />
        <VescFaultCaptureSectionShowcase />
        <FootpadIndicatorShowcase />
        <RimTempArcShowcase />
        <LiveMetricCardShowcase />
        <BoardConfigChangeNoticeShowcase />
        <BoardConfigRouteShowcase />
        <BoardConfigPendingBarShowcase />
        <BoardConfigEditorShowcase />
        <BoardConfigSectionShowcase />
      </PageScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  rimArcRow: { flexDirection: 'row', justifyContent: 'space-between', alignSelf: 'stretch' },
  container: { flex: 1, backgroundColor: theme.neutral.bg },
  content: { padding: 12, gap: 12, paddingBottom: 40 },
  timelineContentDemo: {
    backgroundColor: theme.neutral.surface,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.neutral.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  timelineContentDemoText: {
    color: theme.neutral.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
})
