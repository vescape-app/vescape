import { View } from 'react-native'
import { ArrowCounterClockwiseIcon, CaretDownIcon, CaretUpIcon } from 'phosphor-react-native'
import type {
  BoardConfigChangeDiff,
  BoardConfigRevision,
  BoardConfigRevisionSource,
} from 'vescape-core'

import { Button } from '@/components/base/Button'
import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { theme } from '@/constants/theme'
import { DASH } from '@/helpers/format'
import { formatDateTime, type DateFormat, type TimeFormat } from '@/helpers/time'
import { temperatureFromC, temperatureSymbol, type TemperatureUnit } from '@/helpers/units'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import { ConfigBadge } from '@/modules/board/components/ConfigBadge'
import {
  formatBoardConfigFieldValue,
  formatNumericDisplay,
  isInternalBoardConfigField,
} from '@/modules/board/lib/boardConfigChangeset'
import type { BoardConfigTuningSessionEntry } from '@/modules/board/lib/boardConfigRevisions'
import {
  getFieldLabel,
  type ResolvedBoardConfigField,
} from '@/modules/board/lib/refloatFieldOverlay'

const SOURCE_LABELS: Record<BoardConfigRevisionSource, string> = {
  app: 'App',
  external: 'External',
  revert: 'Revert',
  import: 'Import',
}

function sourceHue(source: BoardConfigRevisionSource) {
  switch (source) {
    case 'app':
      return theme.palette.blue
    case 'external':
      return theme.palette.yellow
    case 'revert':
      return theme.palette.cyan
    case 'import':
      return theme.palette.green
  }
}

function formatDiffValue(
  value: number | boolean | null,
  unit: string | null,
  temperatureUnit: TemperatureUnit,
  resolvedField?: ResolvedBoardConfigField,
): string {
  if (resolvedField) {
    return formatBoardConfigFieldValue(resolvedField, value, temperatureUnit)
  }
  if (value === null) return DASH
  if (typeof value === 'boolean') return value ? 'On' : 'Off'
  if (unit === '°C') {
    return `${formatNumericDisplay(temperatureFromC(value, temperatureUnit), 1)} ${temperatureSymbol(temperatureUnit)}`
  }
  const formatted = formatNumericDisplay(value, 3)
  return unit ? `${formatted} ${unit}` : formatted
}

function RevisionDiffRow({
  diff,
  temperatureUnit,
  resolvedField,
}: {
  diff: BoardConfigChangeDiff
  temperatureUnit: TemperatureUnit
  resolvedField?: ResolvedBoardConfigField
}) {
  const label = resolvedField?.label ?? getFieldLabel(diff.fieldId, { label: diff.label })
  return (
    <Text variant="hint" weight="600" tone="secondary" numberOfLines={2}>
      {label}{' '}
      <Text tone="error" weight="700">
        {formatDiffValue(diff.oldValue, diff.unit, temperatureUnit, resolvedField)}
      </Text>
      {' → '}
      <Text tone="green" weight="700">
        {formatDiffValue(diff.newValue, diff.unit, temperatureUnit, resolvedField)}
      </Text>
    </Text>
  )
}

function RevertActionButton({
  label,
  disabled,
  loading,
  onPress,
  testID,
}: {
  label: string
  disabled: boolean
  loading: boolean
  onPress: () => void
  testID?: string
}) {
  return (
    <Button
      size="sm"
      variant="accent"
      icon={ArrowCounterClockwiseIcon}
      label={loading ? 'Planning…' : label}
      disabled={disabled}
      loading={loading}
      onPress={onPress}
      testID={testID}
    />
  )
}

export function RevisionRow({
  revision,
  isCurrent,
  isOldest = false,
  canRevert,
  planningRevisionId,
  timeFormat,
  dateFormat,
  temperatureUnit,
  resolvedFieldsById,
  profileNamesById,
  nested = false,
  onRevert,
}: {
  revision: BoardConfigRevision
  isCurrent: boolean
  isOldest?: boolean
  canRevert: boolean
  planningRevisionId: number | null
  timeFormat: TimeFormat
  dateFormat: DateFormat
  temperatureUnit: TemperatureUnit
  resolvedFieldsById?: Readonly<Record<string, ResolvedBoardConfigField>>
  profileNamesById?: Readonly<Record<string, string>>
  nested?: boolean
  onRevert: (revisionId: number) => void
}) {
  const styles = useStyles()
  const visibleChanges = revision.changes.filter(
    (diff) => !isInternalBoardConfigField(diff.fieldId),
  )
  const isBaseline = isOldest && visibleChanges.length === 0 && revision.source === 'external'
  const profileName = revision.tuneProfileId ? profileNamesById?.[revision.tuneProfileId] : null
  const emptyDetail = isOldest ? 'Initial snapshot' : 'Config changed (no field-level diff)'
  return (
    <View style={[styles.entry, nested && styles.nestedEntry]}>
      <View style={styles.entryHeader}>
        <Text variant="detail" weight="700">
          {formatDateTime(revision.createdAtMs, timeFormat, dateFormat)}
        </Text>
        {isBaseline ? (
          <ConfigBadge label="Baseline" />
        ) : (
          <ConfigBadge label={SOURCE_LABELS[revision.source]} hue={sourceHue(revision.source)} />
        )}
        {revision.refloatVersion ? (
          <Text variant="caption" weight="600" tone="muted">
            v{revision.refloatVersion}
          </Text>
        ) : null}
        <View style={styles.headerSpacer} />
        {isCurrent ? (
          <Text variant="caption" weight="700" tone="muted">
            Current
          </Text>
        ) : (
          <RevertActionButton
            label="Restore"
            disabled={!canRevert || planningRevisionId !== null}
            loading={planningRevisionId === revision.id}
            onPress={() => onRevert(revision.id)}
            testID={`config-revision-revert-${revision.id}`}
          />
        )}
      </View>
      {revision.tuneProfileId ? (
        <Text variant="caption" weight="600" tone="muted">
          {profileName ? `Synced from profile ${profileName}` : 'Synced from a Tune profile'}
        </Text>
      ) : null}
      {visibleChanges.length > 0 ? (
        <View style={styles.diffs}>
          {visibleChanges.map((diff) => (
            <RevisionDiffRow
              key={diff.fieldId}
              diff={diff}
              temperatureUnit={temperatureUnit}
              resolvedField={resolvedFieldsById?.[diff.fieldId]}
            />
          ))}
        </View>
      ) : (
        <Text variant="hint" weight="600" tone="muted">
          {emptyDetail}
        </Text>
      )}
    </View>
  )
}

export function TuningSessionCard({
  session,
  latestRevisionId,
  oldestRevisionId,
  expanded,
  canRevert,
  planningRevisionId,
  timeFormat,
  dateFormat,
  temperatureUnit,
  resolvedFieldsById,
  profileNamesById,
  onToggleExpand,
  onRevert,
}: {
  session: BoardConfigTuningSessionEntry
  latestRevisionId: number | null
  oldestRevisionId: number | null
  expanded: boolean
  canRevert: boolean
  planningRevisionId: number | null
  timeFormat: TimeFormat
  dateFormat: DateFormat
  temperatureUnit: TemperatureUnit
  resolvedFieldsById?: Readonly<Record<string, ResolvedBoardConfigField>>
  profileNamesById?: Readonly<Record<string, string>>
  onToggleExpand: () => void
  onRevert: (revisionId: number) => void
}) {
  const styles = useStyles()
  const preSessionId = session.preSessionRevisionId
  const visibleNetChanges = session.netChanges.filter(
    (diff) => !isInternalBoardConfigField(diff.fieldId),
  )
  return (
    <View style={styles.entry}>
      <View style={styles.entryHeader}>
        <Touchable
          onPress={onToggleExpand}
          expanded={expanded}
          style={styles.sessionToggle}
          testID={`config-session-toggle-${session.id}`}
        >
          {expanded ? (
            <CaretUpIcon size={14} color={theme.neutral.textSecondary} weight="bold" />
          ) : (
            <CaretDownIcon size={14} color={theme.neutral.textSecondary} weight="bold" />
          )}
          <Text variant="detail" weight="700">
            {formatDateTime(session.endedAtMs, timeFormat, dateFormat)}
          </Text>
        </Touchable>
        <ConfigBadge
          label={`Tuning session · ${session.revisions.length}`}
          hue={sourceHue('app')}
        />
        <View style={styles.headerSpacer} />
        {preSessionId !== null ? (
          <RevertActionButton
            label="Undo session"
            disabled={!canRevert || planningRevisionId !== null}
            loading={planningRevisionId === preSessionId}
            onPress={() => onRevert(preSessionId)}
            testID={`config-session-revert-${session.id}`}
          />
        ) : null}
      </View>

      {visibleNetChanges.length > 0 ? (
        <View style={styles.diffs}>
          {visibleNetChanges.map((diff) => (
            <RevisionDiffRow
              key={diff.fieldId}
              diff={diff}
              temperatureUnit={temperatureUnit}
              resolvedField={resolvedFieldsById?.[diff.fieldId]}
            />
          ))}
        </View>
      ) : (
        <Text variant="hint" weight="600" tone="muted">
          No net change across session
        </Text>
      )}

      {expanded ? (
        <View style={styles.sessionRevisions}>
          {session.revisions.map((revision) => (
            <RevisionRow
              key={revision.id}
              revision={revision}
              isCurrent={revision.id === latestRevisionId}
              isOldest={revision.id === oldestRevisionId}
              canRevert={canRevert}
              planningRevisionId={planningRevisionId}
              timeFormat={timeFormat}
              dateFormat={dateFormat}
              temperatureUnit={temperatureUnit}
              resolvedFieldsById={resolvedFieldsById}
              profileNamesById={profileNamesById}
              nested
              onRevert={onRevert}
            />
          ))}
        </View>
      ) : null}
    </View>
  )
}

const useStyles = createThemedStyles((t) => ({
  entry: {
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: t.neutral.border,
    gap: 6,
  },
  nestedEntry: {
    paddingVertical: 8,
  },
  entryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  headerSpacer: {
    flex: 1,
  },
  sessionToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sessionRevisions: {
    marginTop: 6,
    marginLeft: 6,
    paddingLeft: 10,
    borderLeftWidth: 2,
    borderLeftColor: t.neutral.border,
  },
  diffs: {
    gap: 2,
  },
}))
