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
import { Pressable, StyleSheet, View } from 'react-native'

import { openExternalUrl } from '@/components/base/openExternalUrl'
import { Text } from '@/components/base/Text'
import { RadioIndicator } from '@/components/controls/RadioIndicator'
import { Switch } from '@/components/controls/Switch'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { SettingsRow } from '@/components/settings/SettingsRow'
import { SettingsSectionTitle } from '@/components/settings/SettingsSectionTitle'
import { theme, type ThemeColor } from '@/constants/theme'
import { fmtRideDuration, formatBytes } from '@/helpers/format'
import { formatDateTime } from '@/helpers/time'
import { formatRideDistanceMeters } from '@/helpers/units'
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
  return (
    <View
      style={[
        styles.gpsPill,
        { backgroundColor: theme.palette.amber.bg, borderColor: theme.palette.amber.border },
      ]}
    >
      <MapPinIcon size={13} color={theme.palette.amber.color} weight="duotone" />
      <Text style={[styles.gpsText, { color: theme.palette.amber.text }]}>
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
  const neutral = useResolvedNeutralColors()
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
        right={
          <Switch
            value={on}
            onValueChange={onToggle}
            disabled={empty || unsendable || blocked}
            accessibilityLabel={label}
          />
        }
      />
      {on ? (
        <View style={styles.picks}>
          <GpsPill />
          {options.map((option) => (
            <Pressable
              key={option.key}
              onPress={() => onPick(option.key)}
              disabled={option.disabled}
              style={({ pressed }) => [
                styles.pick,
                option.disabled && styles.pickDisabled,
                pressed && { backgroundColor: neutral.surface },
              ]}
            >
              <RadioIndicator selected={option.selected} accent={color} />
              <View style={styles.pickBody}>
                <Text style={styles.pickLabel}>{option.label}</Text>
                <Text style={styles.pickDetail} numberOfLines={1}>
                  {option.detail}
                </Text>
              </View>
            </Pressable>
          ))}
          {notice ? <Text style={styles.pickNotice}>{notice}</Text> : null}
        </View>
      ) : null}
    </SettingsCard>
  )
}

export function IncludeStep({ report }: { report: ProblemReport }) {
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
              right={
                <Switch
                  value={report.include[item.key]}
                  onValueChange={(value) =>
                    report.setInclude((current) => ({ ...current, [item.key]: value }))
                  }
                  accessibilityLabel={item.label}
                />
              }
            />
          ))}
          <SettingsRow
            icon={DeviceMobileIcon}
            label="Always included"
            hint="Phone, app and storage basics"
            onPress={() => setAlwaysOpen((open) => !open)}
            right={
              <View style={alwaysOpen ? styles.caretOpen : null}>
                <CaretDownIcon size={18} color={neutral.textMuted} weight="bold" />
              </View>
            }
          >
            {alwaysOpen ? (
              <View style={styles.always}>
                {ALWAYS_INCLUDED.map((line) => (
                  <Text key={line} style={styles.alwaysLine}>
                    {`•  ${line}`}
                  </Text>
                ))}
                <Text style={styles.alwaysNote}>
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
      <View style={[styles.privacy, { backgroundColor: neutral.surface }]}>
        <ShieldCheckIcon size={18} color={theme.palette.green.color} weight="duotone" />
        <Text style={styles.privacyText}>
          Your files, diagnostics and contact details stay private with the Vescape team. Your
          description and basic app details may go into a public ticket so we can track the fix.
          Rides and Debug Recordings are sent only if you turn them on.{' '}
          <Text
            style={[styles.privacyLink, { color: theme.palette.sky.color }]}
            onPress={() => openExternalUrl(PRIVACY_POLICY_URL, 'report_problem_privacy_link')}
          >
            Privacy policy
          </Text>
        </Text>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    gap: 14,
  },
  section: {
    gap: 8,
  },
  picks: {
    paddingHorizontal: 14,
    paddingBottom: 12,
    gap: 4,
  },
  pick: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 6,
    paddingVertical: 8,
    borderRadius: 8,
  },
  pickDisabled: {
    opacity: 0.5,
  },
  pickBody: {
    flex: 1,
    gap: 2,
  },
  pickLabel: {
    color: theme.neutral.textPrimary,
    fontSize: 14,
    fontWeight: '600',
  },
  pickDetail: {
    color: theme.neutral.textMuted,
    fontSize: 12,
  },
  pickNotice: {
    color: theme.neutral.textMuted,
    fontSize: 12,
    marginTop: 4,
    marginLeft: 6,
  },
  gpsPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginBottom: 4,
  },
  gpsText: {
    fontSize: 12,
    fontWeight: '700',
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
  alwaysLine: {
    color: theme.neutral.textSecondary,
    fontSize: 13,
  },
  alwaysNote: {
    color: theme.neutral.textMuted,
    fontSize: 12,
    marginTop: 4,
  },
  privacy: {
    flexDirection: 'row',
    gap: 10,
    borderRadius: 12,
    padding: 14,
  },
  privacyText: {
    flex: 1,
    color: theme.neutral.textSecondary,
    fontSize: 12,
    lineHeight: 18,
  },
  privacyLink: {
    fontWeight: '700',
  },
})
