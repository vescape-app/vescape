import type { ReactNode, RefObject } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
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
} from 'phosphor-react-native'
import type { BoardLink } from 'vescape-core'

import { Button } from '@/components/base/Button'
import { InlineError } from '@/components/base/InlineError'
import { Text } from '@/components/base/Text'
import { IconHero } from '@/components/settings/IconHero'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { SettingsRow } from '@/components/settings/SettingsRow'
import { SettingsSectionTitle } from '@/components/settings/SettingsSectionTitle'
import { interaction, theme } from '@/constants/theme'
import { useResolvedNeutralColors } from '@/hooks/useTheme'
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
  alertsAnchorRef: RefObject<View | null>
  onOpenAlertMetric: (metric: AlertPresetMetric) => void
  warningCounts: { active: number; dismissed: number }
  warningsAnchorRef: RefObject<View | null>
  onOpenWarnings: () => void
  faultCount: number
  faultsAnchorRef: RefObject<View | null>
  onOpenFaults: () => void
  onOpenConfig: () => void
  onOpenBattery: () => void
  batteryAnchorRef: RefObject<View | null>
  appearanceAnchorRef: RefObject<View | null>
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
  alertsAnchorRef,
  onOpenAlertMetric,
  warningCounts,
  warningsAnchorRef,
  onOpenWarnings,
  faultCount,
  faultsAnchorRef,
  onOpenFaults,
  onOpenConfig,
  onOpenBattery,
  batteryAnchorRef,
  appearanceAnchorRef,
  onOpenAppearance,
  onLink,
  onRelink,
  onUnlink,
  onRemove,
}: EditBoardSettingsProps) {
  const neutral = useResolvedNeutralColors()
  const batteryHint = batterySummary.hint
    ? `${batterySummary.value} · ${batterySummary.hint}`
    : batterySummary.value
  const hasActiveWarnings = warningCounts.active > 0
  const hasFaults = faultCount > 0

  return (
    <>
      <IconHero
        media={
          <View ref={appearanceAnchorRef} collapsable={false}>
            <Pressable
              style={styles.modelPreview}
              onPress={onOpenAppearance}
              accessibilityRole="button"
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
            </Pressable>
          </View>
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

      <View
        style={[
          styles.healthStrip,
          { backgroundColor: neutral.surfaceDeep, borderColor: neutral.border },
        ]}
      >
        <View ref={warningsAnchorRef} collapsable={false} style={styles.healthCell}>
          <Pressable
            style={({ pressed }) => [
              styles.healthButton,
              pressed && { backgroundColor: neutral.surface },
            ]}
            android_ripple={interaction.ripple}
            onPress={onOpenWarnings}
            testID="edit-board-warnings-row"
          >
            <EngineIcon
              size={18}
              color={hasActiveWarnings ? theme.status.caution.color : theme.neutral.textMuted}
              weight="duotone"
            />
            <Text style={styles.healthLabel}>Warnings</Text>
            <Text style={styles.healthValue} numberOfLines={1}>
              {formatWarningCounts(warningCounts)}
            </Text>
          </Pressable>
        </View>
        <View style={[styles.healthDivider, { backgroundColor: neutral.border }]} />
        <View ref={faultsAnchorRef} collapsable={false} style={styles.healthCell}>
          <Pressable
            style={({ pressed }) => [
              styles.healthButton,
              pressed && { backgroundColor: neutral.surface },
            ]}
            android_ripple={interaction.ripple}
            onPress={onOpenFaults}
            testID="edit-board-faults-row"
          >
            <WarningDiamondIcon
              size={18}
              color={hasFaults ? theme.status.caution.color : theme.neutral.textMuted}
              weight="duotone"
            />
            <Text style={styles.healthLabel}>VESC faults</Text>
            <Text style={styles.healthValue} numberOfLines={1}>
              {faultCount > 0 ? `${faultCount} recorded` : 'None recorded'}
            </Text>
          </Pressable>
        </View>
        <View style={[styles.healthDivider, { backgroundColor: neutral.border }]} />
        <View style={styles.healthCell}>
          <Pressable
            style={({ pressed }) => [
              styles.healthButton,
              pressed && { backgroundColor: neutral.surface },
            ]}
            android_ripple={interaction.ripple}
            onPress={onOpenConfig}
            testID="board-config-button"
          >
            <WrenchIcon size={18} color={theme.neutral.textMuted} weight="duotone" />
            <Text style={styles.healthLabel}>Board config</Text>
            <Text style={styles.healthValue} numberOfLines={1}>
              {(link?.refloatVersion && formatRefloatVersion(link.refloatVersion)) ??
                (link?.refloatBaseVersion
                  ? `Refloat ${link.refloatBaseVersion}`
                  : link
                    ? 'Read & edit'
                    : 'Not linked')}
            </Text>
          </Pressable>
        </View>
      </View>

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

        <View ref={batteryAnchorRef} collapsable={false}>
          <SettingsRow
            icon={BatteryChargingIcon}
            iconColor={theme.settingsIcon.battery}
            label={batterySummary.title}
            hint={batteryHint}
            onPress={onOpenBattery}
            testID="edit-board-battery-row"
          />
        </View>

        {topSpeedRow}
      </SettingsCard>

      <SettingsSectionTitle>Alerts</SettingsSectionTitle>
      <View ref={alertsAnchorRef} collapsable={false}>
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
      </View>

      <Pressable
        style={({ pressed }) => [styles.removeSection, pressed && styles.removeSectionPressed]}
        android_ripple={interaction.ripple}
        onPress={onRemove}
      >
        <TrashIcon size={14} color={theme.status.error.text} weight="bold" />
        <Text style={styles.removeLabel}>Remove board</Text>
      </Pressable>
    </>
  )
}

function formatWarningCounts(counts: { active: number; dismissed: number }): string {
  const parts: string[] = []
  if (counts.active > 0) parts.push(`${counts.active} active`)
  if (counts.dismissed > 0) parts.push(`${counts.dismissed} dismissed`)
  return parts.length > 0 ? parts.join(' · ') : 'None'
}

const styles = StyleSheet.create({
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
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
  },
  healthCell: {
    flex: 1,
  },
  healthButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    paddingHorizontal: 8,
    gap: 3,
  },
  healthDivider: {
    width: 1,
  },
  healthLabel: {
    color: theme.neutral.textPrimary,
    fontSize: 13,
    fontWeight: '600',
  },
  healthValue: {
    color: theme.neutral.textMuted,
    fontSize: 11,
    fontWeight: '500',
  },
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
  removeSection: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 14,
    marginTop: 8,
    borderRadius: 12,
  },
  removeSectionPressed: {
    backgroundColor: interaction.pressedBg,
  },
  removeLabel: {
    color: theme.status.error.text,
    fontSize: 14,
    fontWeight: '600',
  },
})
