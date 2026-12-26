import type { ReactNode } from 'react'
import { View } from 'react-native'
import {
  ArrowsClockwiseIcon,
  BatteryChargingIcon,
  BluetoothIcon,
  EngineIcon,
  LinkBreakIcon,
  LinkIcon,
  PencilSimpleIcon,
  TrashIcon,
  WarningDiamondIcon,
  WrenchIcon,
  type Icon,
} from 'phosphor-react-native'
import type { BoardLink } from 'vescape-core'

import { Button } from '@/components/base/Button'
import { Card } from '@/components/base/Card'
import { InlineError } from '@/components/base/InlineError'
import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { IconHero } from '@/components/settings/IconHero'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { SettingsRow } from '@/components/settings/SettingsRow'
import { SettingsSectionTitle } from '@/components/settings/SettingsSectionTitle'
import { interaction, theme } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import type { BoardAlertRowSummary } from '@/modules/alerts/hooks/useBoardAlertsEditor'
import type { AlertPresetMetric } from '@/modules/alerts/lib/alertPresets'
import { AnimatedBoardPreview } from '@/modules/board/components/add-board-wizard/AnimatedBoardPreview'
import { ALERT_METRIC_META } from '@/modules/board/components/add-board-wizard/alertMetricMeta'
import { BoardNameField } from '@/modules/board/components/BoardNameField'
import { boardStatusDotColor } from '@/modules/board/components/BoardPill'
import { OdometerCounter, SavedOdometerCounter } from '@/modules/board/components/OdometerCounter'
import type { BatterySummary } from '@/modules/board/lib/boardSetup'
import { formatBoardLinkFacts, formatRefloatVersion } from '@/modules/board/lib/boardTransport'
import { liveTelemetryRuntime } from '@/modules/board/lib/liveTelemetryRuntime'
import { railColorOption } from '@/modules/board/lib/railColor'
import { railPreset } from '@/modules/board/lib/railPresets'

interface EditBoardSettingsProps {
  name: string
  railId?: string
  railColorId?: string
  nameSaving?: boolean
  nameError?: string | null
  onSaveName: (name: string) => Promise<void> | void
  odometerMeters?: number | null
  odometerLive?: boolean
  bleStatus?: string
  link: BoardLink | null
  linkSaving?: boolean
  linkError?: string | null
  batterySummary: BatterySummary
  topSpeedRow?: ReactNode
  alertSummaries: BoardAlertRowSummary[]
  onOpenAlertMetric: (metric: AlertPresetMetric) => void
  warningCounts: { active: number; dismissed: number }
  onOpenWarnings: () => void
  faultCount: number
  onOpenFaults: () => void
  onOpenConfig: () => void
  onOpenBattery: () => void
  onOpenAppearance: () => void
  onLink: () => void
  onRelink: () => void
  onUnlink: () => void
  onRemove: () => void
}

export function EditBoardSettings({
  name,
  railId,
  railColorId,
  nameSaving = false,
  nameError,
  onSaveName,
  odometerMeters = null,
  odometerLive = false,
  bleStatus = 'idle',
  link,
  linkSaving = false,
  linkError,
  batterySummary,
  topSpeedRow,
  alertSummaries,
  onOpenAlertMetric,
  warningCounts,
  onOpenWarnings,
  faultCount,
  onOpenFaults,
  onOpenConfig,
  onOpenBattery,
  onOpenAppearance,
  onLink,
  onRelink,
  onUnlink,
  onRemove,
}: EditBoardSettingsProps) {
  const styles = useStyles()
  const batteryHint = batterySummary.hint
    ? `${batterySummary.value} · ${batterySummary.hint}`
    : batterySummary.value

  return (
    <>
      <IconHero
        media={
          <Touchable
            style={styles.modelPreview}
            onPress={onOpenAppearance}
            accessibilityLabel="Edit board appearance"
            testID="edit-board-appearance-button"
          >
            <AnimatedBoardPreview
              railId={railPreset(railId).id}
              railColorId={railColorOption(railColorId).id}
              size={260}
            />
            <View style={styles.editBadge}>
              <PencilSimpleIcon size={18} color={theme.neutral.textPrimary} weight="duotone" />
            </View>
          </Touchable>
        }
      >
        <BoardNameField
          name={name}
          saving={nameSaving}
          statusColor={boardStatusDotColor(bleStatus)}
          onSave={onSaveName}
        />
        <InlineError message={nameError} align="center" />
        {odometerLive ? (
          <OdometerCounter meters={liveTelemetryRuntime.values.odometerM} />
        ) : odometerMeters != null ? (
          <SavedOdometerCounter meters={odometerMeters} />
        ) : null}
      </IconHero>

      <Card style={styles.healthStrip}>
        <HealthCell
          icon={EngineIcon}
          label="Warnings"
          value={formatWarningCounts(warningCounts)}
          alarmed={warningCounts.active > 0}
          onPress={onOpenWarnings}
          testID="edit-board-warnings-row"
        />
        <View style={styles.healthDivider} />
        <HealthCell
          icon={WarningDiamondIcon}
          label="VESC faults"
          value={faultCount > 0 ? `${faultCount} recorded` : 'None recorded'}
          alarmed={faultCount > 0}
          onPress={onOpenFaults}
          testID="edit-board-faults-row"
        />
        <View style={styles.healthDivider} />
        <HealthCell
          icon={WrenchIcon}
          label="Board config"
          value={configSummary(link)}
          onPress={onOpenConfig}
          testID="board-config-button"
        />
      </Card>

      <SettingsSectionTitle>Setup</SettingsSectionTitle>
      <SettingsCard>
        <SettingsRow
          icon={BluetoothIcon}
          iconColor={theme.palette.sky.color}
          label="Board Link"
          hint={link ? formatBoardLinkFacts(link) : 'Not linked. Probe a device to ride'}
        >
          <View style={styles.linkActions}>
            {link ? (
              <>
                <Button
                  style={styles.linkAction}
                  label="Re-link"
                  icon={ArrowsClockwiseIcon}
                  variant="tune"
                  size="sm"
                  loading={linkSaving}
                  onPress={onRelink}
                  testID="edit-board-relink-button"
                />
                <Button
                  style={styles.linkAction}
                  label="Unlink"
                  icon={LinkBreakIcon}
                  variant="destructive"
                  size="sm"
                  loading={linkSaving}
                  onPress={onUnlink}
                  testID="edit-board-unlink-button"
                />
              </>
            ) : (
              <Button
                style={styles.linkAction}
                label="Link"
                icon={LinkIcon}
                variant="accent"
                size="sm"
                loading={linkSaving}
                onPress={onLink}
                testID="edit-board-link-button"
              />
            )}
          </View>
          <InlineError message={linkError} style={styles.linkError} />
        </SettingsRow>

        <SettingsRow
          icon={BatteryChargingIcon}
          iconColor={theme.settingsIcon.battery}
          label={batterySummary.title}
          hint={batteryHint}
          onPress={onOpenBattery}
          testID="edit-board-battery-row"
        />

        {topSpeedRow}
      </SettingsCard>

      <SettingsSectionTitle>Alerts</SettingsSectionTitle>
      <SettingsCard>
        {alertSummaries.map(({ metric, summary }) => (
          <SettingsRow
            key={metric}
            icon={ALERT_METRIC_META[metric].icon}
            iconColor={theme.palette.amber.color}
            label={ALERT_METRIC_META[metric].name}
            hint={summary}
            onPress={() => onOpenAlertMetric(metric)}
            testID={`edit-board-alert-${metric}`}
          />
        ))}
      </SettingsCard>

      <Button
        label="Remove board"
        variant="link"
        size="lg"
        accent={theme.status.error.color}
        icon={TrashIcon}
        onPress={onRemove}
        style={styles.remove}
      />
    </>
  )
}

function HealthCell({
  icon: CellIcon,
  label,
  value,
  alarmed = false,
  onPress,
  testID,
}: {
  icon: Icon
  label: string
  value: string
  alarmed?: boolean
  onPress: () => void
  testID: string
}) {
  const styles = useStyles()
  return (
    <Touchable
      feedback="row"
      android_ripple={interaction.ripple}
      style={styles.healthCell}
      onPress={onPress}
      testID={testID}
    >
      <CellIcon
        size={18}
        color={alarmed ? theme.status.caution.color : theme.neutral.textMuted}
        weight="duotone"
      />
      <Text variant="detail" weight="600">
        {label}
      </Text>
      <Text variant="caption" tone="muted" numberOfLines={1}>
        {value}
      </Text>
    </Touchable>
  )
}

function configSummary(link: BoardLink | null): string {
  if (!link) return 'Not linked'
  return (
    (link.refloatVersion && formatRefloatVersion(link.refloatVersion)) ??
    (link.refloatBaseVersion ? `Refloat ${link.refloatBaseVersion}` : 'Read & edit')
  )
}

function formatWarningCounts(counts: { active: number; dismissed: number }): string {
  const parts: string[] = []
  if (counts.active > 0) parts.push(`${counts.active} active`)
  if (counts.dismissed > 0) parts.push(`${counts.dismissed} dismissed`)
  return parts.length > 0 ? parts.join(' · ') : 'None'
}

const useStyles = createThemedStyles((t) => ({
  modelPreview: {
    width: 260,
    height: 150,
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  editBadge: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 30,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  healthStrip: {
    flexDirection: 'row',
  },
  healthCell: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    paddingHorizontal: 8,
    gap: 3,
  },
  healthDivider: {
    width: 1,
    backgroundColor: t.neutral.border,
  },
  remove: { marginTop: 8 },
  linkError: { paddingHorizontal: 14, paddingBottom: 12 },
  linkActions: {
    flexDirection: 'row',
    gap: 10,
    paddingLeft: 58,
    paddingRight: 14,
    paddingBottom: 14,
  },
  linkAction: {
    flex: 1,
  },
}))
