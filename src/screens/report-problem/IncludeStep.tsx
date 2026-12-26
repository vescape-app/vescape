import {
  CaretDownIcon,
  CpuIcon,
  DeviceMobileIcon,
  GearSixIcon,
  MapPinIcon,
  PathIcon,
  PulseIcon,
  ShieldCheckIcon,
  WaveformIcon,
  type Icon,
} from 'phosphor-react-native'
import { useState } from 'react'
import { View } from 'react-native'

import { ListRow } from '@/components/base/ListRow'
import { openExternalUrl } from '@/components/base/openExternalUrl'
import { Text } from '@/components/base/Text'
import { RadioIndicator } from '@/components/controls/RadioIndicator'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { SettingsRow } from '@/components/settings/SettingsRow'
import { SettingsSectionTitle } from '@/components/settings/SettingsSectionTitle'
import { theme, type ThemeColor } from '@/constants/theme'
import { fmtRideDuration, formatBytes } from '@/helpers/format'
import { formatDateTime } from '@/helpers/time'
import { formatRideDistanceMeters } from '@/helpers/units'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import { useUserPreferences } from '@/hooks/useUserPreferences'
import { useResolvedNeutralColors } from '@/hooks/useTheme'
import { REPORT_CATEGORIES, type ReportPicker } from '@/screens/report-problem/reportCategories'
import { MAX_ATTACHMENTS } from '@/screens/report-problem/problemReportProtocol'
import {
  isSendableRecording,
  MAX_RIDES,
  type IncludeOptions,
  type ProblemReport,
} from '@/screens/report-problem/useProblemReport'

const PRIVACY_POLICY_URL = 'https://vescape.app/privacy'
const TOO_LARGE = 'Too large to send, over 1 GB'
const FILES_FULL = `Up to ${MAX_ATTACHMENTS} files per report. Remove one first.`

const ALWAYS_INCLUDED = [
  'App version and build, OS version, phone model, language, time zone',
  'Vescape Account ID, if you are signed in',
  'Bluetooth, location and notification permissions',
  'Sync, maintenance and watch companion status',
  'Database row counts and sizes',
  'Storage used per folder, without file names',
  'Free disk space and memory, battery optimization',
]

const APP_DATA: {
  key: keyof IncludeOptions
  icon: Icon
  color: ThemeColor
  label: string
  hint: string
}[] = [
  {
    key: 'diagnosticEvents',
    icon: PulseIcon,
    color: theme.palette.orange.color,
    label: 'Diagnostic Events',
    hint: 'The last 500 connection and app events',
  },
  {
    key: 'appSettings',
    icon: GearSixIcon,
    color: theme.palette.sky.color,
    label: 'App Settings',
    hint: 'Preferences and alerts. Saved locations are removed.',
  },
  {
    key: 'boards',
    icon: CpuIcon,
    color: theme.palette.purple.color,
    label: 'Boards & Board Configs',
    hint: 'Saved boards, Refloat and motor configs, Tune Profiles, warnings, faults',
  },
]

interface PickOption {
  key: string
  label: string
  detail: string
  selected: boolean
  disabled?: boolean
}

function GpsPill() {
  const styles = useStyles()
  return (
    <View style={styles.gpsPill}>
      <MapPinIcon size={theme.iconSize.sm} color={theme.palette.amber.color} weight="duotone" />
      <Text variant="hint" tone="amber" weight="700">
        Contains GPS location
      </Text>
    </View>
  )
}

function PickerCard({
  icon,
  color,
  label,
  hint,
  emptyHint,
  on,
  onToggle,
  full,
  options,
  onPick,
  notice,
  testID,
}: {
  icon: Icon
  color: ThemeColor
  label: string
  hint: string
  emptyHint: string
  on: boolean
  onToggle: () => void
  full: boolean
  options: PickOption[]
  onPick: (key: string) => void
  notice: string | null
  testID: string
}) {
  const styles = useStyles()
  const empty = options.length === 0
  const blocked = !on && full
  const unsendable = !empty && options.every((option) => option.disabled)
  return (
    <SettingsCard>
      <SettingsRow
        testID={testID}
        icon={icon}
        iconColor={color}
        label={label}
        hint={empty ? emptyHint : unsendable ? TOO_LARGE : blocked ? FILES_FULL : hint}
        control="switch"
        checked={on}
        disabled={empty || unsendable || blocked}
        onPress={onToggle}
      />
      {on ? (
        <View style={styles.picks}>
          <GpsPill />
          {options.map((option) => (
            <ListRow
              key={option.key}
              density="compact"
              leading={<RadioIndicator selected={option.selected} accent={color} />}
              label={option.label}
              hint={option.detail}
              truncate
              accessibilityRole="checkbox"
              checked={option.selected}
              chevron={false}
              disabled={option.disabled}
              onPress={() => onPick(option.key)}
            />
          ))}
          {notice ? (
            <Text variant="hint" tone="muted" style={styles.pickNotice}>
              {notice}
            </Text>
          ) : null}
        </View>
      ) : null}
    </SettingsCard>
  )
}

export function IncludeStep({ report }: { report: ProblemReport }) {
  const styles = useStyles()
  const neutral = useResolvedNeutralColors()
  const { distanceUnit, timeFormat, dateFormat } = useUserPreferences()
  const [alwaysOpen, setAlwaysOpen] = useState(false)
  const meta = report.category ? REPORT_CATEGORIES[report.category] : null
  const suggested = meta?.suggested ?? []
  const pickers: ReportPicker[] = ['rides', 'recordings']
  const other = pickers.filter((picker) => !suggested.includes(picker))

  const rideOptions: PickOption[] = report.rides.map((ride) => ({
    key: ride.id,
    label: formatDateTime(ride.startAtMs, timeFormat, dateFormat),
    detail: [
      ride.distanceM == null ? null : formatRideDistanceMeters(ride.distanceM, distanceUnit),
      fmtRideDuration((ride.endAtMs - ride.startAtMs) / 1000),
      ride.boardName || null,
    ]
      .filter(Boolean)
      .join(' · '),
    selected: report.selectedRideIds.includes(ride.id),
  }))
  const recordingOptions: PickOption[] = report.recordings.map((recording) => ({
    key: recording.name,
    label: formatDateTime(recording.createdAt, timeFormat, dateFormat),
    detail: isSendableRecording(recording)
      ? formatBytes(recording.sizeBytes)
      : `${formatBytes(recording.sizeBytes)} · ${TOO_LARGE}`,
    selected: report.selectedRecordingNames.includes(recording.name),
    disabled: !isSendableRecording(recording),
  }))
  const full = report.slotsLeft <= 0
  const rideLimitReached = report.selectedRideIds.length >= MAX_RIDES

  const renderPicker = (picker: ReportPicker) =>
    picker === 'rides' ? (
      <PickerCard
        key={picker}
        testID="report-include-rides"
        icon={PathIcon}
        color={theme.palette.green.color}
        label="Rides"
        hint="Ride Track, stats, markers and weather. Up to 3."
        emptyHint="No rides recorded yet"
        on={report.ridesOn}
        onToggle={report.toggleRides}
        full={full}
        options={rideOptions}
        onPick={report.toggleRide}
        notice={rideLimitReached ? 'Up to 3 rides. Unselect one first.' : full ? FILES_FULL : null}
      />
    ) : (
      <PickerCard
        key={picker}
        testID="report-include-recordings"
        icon={WaveformIcon}
        color={theme.palette.cyan.color}
        label="Debug Recordings"
        hint="Raw board traffic from a recorded session"
        emptyHint="No Debug Recordings on this phone"
        on={report.recordingsOn}
        onToggle={report.toggleRecordings}
        full={full}
        options={recordingOptions}
        onPick={report.toggleRecording}
        notice={full ? FILES_FULL : null}
      />
    )

  return (
    <View style={styles.container}>
      {meta && suggested.length > 0 ? (
        <View style={styles.section}>
          <SettingsSectionTitle>{`Helps with ${meta.label} problems`}</SettingsSectionTitle>
          {suggested.map(renderPicker)}
        </View>
      ) : null}
      <View style={styles.section}>
        <SettingsSectionTitle>App data</SettingsSectionTitle>
        <SettingsCard>
          {APP_DATA.map((item) => (
            <SettingsRow
              key={item.key}
              testID={`report-include-${item.key}`}
              icon={item.icon}
              iconColor={item.color}
              label={item.label}
              hint={item.hint}
              control="switch"
              checked={report.include[item.key]}
              onPress={() =>
                report.setInclude((current) => ({ ...current, [item.key]: !current[item.key] }))
              }
            />
          ))}
          <SettingsRow
            icon={DeviceMobileIcon}
            label="Always included"
            hint="Phone, app and storage basics"
            expanded={alwaysOpen}
            onPress={() => setAlwaysOpen((open) => !open)}
            right={
              <View style={alwaysOpen ? styles.caretOpen : null}>
                <CaretDownIcon size={theme.iconSize.lg} color={neutral.textMuted} weight="bold" />
              </View>
            }
          >
            {alwaysOpen ? (
              <View style={styles.always}>
                {ALWAYS_INCLUDED.map((line) => (
                  <Text key={line} variant="detail" tone="secondary">
                    {`•  ${line}`}
                  </Text>
                ))}
                <Text variant="hint" tone="muted" style={styles.alwaysNote}>
                  A few kilobytes. No locations, no file names, no ride data.
                </Text>
              </View>
            ) : null}
          </SettingsRow>
        </SettingsCard>
      </View>
      {other.length > 0 ? (
        <View style={styles.section}>
          <SettingsSectionTitle>Also available</SettingsSectionTitle>
          {other.map(renderPicker)}
        </View>
      ) : null}
      <View style={styles.privacy}>
        <ShieldCheckIcon
          size={theme.iconSize.lg}
          color={theme.palette.green.color}
          weight="duotone"
        />
        <Text variant="note" tone="secondary" style={styles.privacyText}>
          Your files, diagnostics and contact details stay private with the Vescape team. Your
          description and basic app details may go into a public ticket so we can track the fix.
          Rides and Debug Recordings are sent only if you turn them on.{' '}
          <Text
            variant="note"
            tone="sky"
            weight="700"
            onPress={() => openExternalUrl(PRIVACY_POLICY_URL, 'report_problem_privacy_link')}
          >
            Privacy policy
          </Text>
        </Text>
      </View>
    </View>
  )
}

const useStyles = createThemedStyles((t) => ({
  container: {
    gap: 14,
  },
  section: {
    gap: theme.space.sm,
  },
  picks: {
    paddingHorizontal: 14,
    paddingBottom: theme.space.md,
    gap: theme.space.xs,
  },
  pickNotice: {
    marginTop: theme.space.xs,
    marginLeft: 6,
  },
  gpsPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    borderWidth: 1,
    borderRadius: theme.radius.pill,
    backgroundColor: t.palette.amber.bg,
    borderColor: t.palette.amber.border,
    paddingHorizontal: 10,
    paddingVertical: theme.space.xs,
    marginBottom: theme.space.xs,
  },
  caretOpen: {
    transform: [{ rotate: '180deg' }],
  },
  always: {
    paddingLeft: 58,
    paddingRight: 14,
    paddingBottom: 14,
    gap: 6,
  },
  alwaysNote: {
    marginTop: theme.space.xs,
  },
  privacy: {
    flexDirection: 'row',
    gap: 10,
    borderRadius: theme.radius.md,
    padding: 14,
    backgroundColor: t.neutral.surface,
  },
  privacyText: {
    flex: 1,
  },
}))
