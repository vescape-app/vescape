import type { ReactNode, RefObject } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { Text } from '@/components/base/Text'
import {
  BatteryChargingIcon,
  LinkIcon,
  TrashIcon,
  EngineIcon,
  WarningDiamondIcon,
  PencilSimpleIcon,
} from 'phosphor-react-native'
import type { BoardLink } from 'vescape-core'

import { BoardNameField } from '@/modules/board/components/BoardNameField'
import { BoardSettingRow } from '@/modules/board/components/BoardSettingRow'
import { OdometerCounter, SavedOdometerCounter } from '@/modules/board/components/OdometerCounter'
import { liveTelemetryRuntime } from '@/modules/board/lib/liveTelemetryRuntime'
import { Button } from '@/components/base/Button'
import { IconHero } from '@/components/settings/IconHero'
import { AnimatedBoardPreview } from '@/modules/board/components/add-board-wizard/AnimatedBoardPreview'
import { railColorOption } from '@/modules/board/lib/railColor'
import { railPreset } from '@/modules/board/lib/railPresets'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { SettingsRow } from '@/components/settings/SettingsRow'
import { interaction, theme } from '@/constants/theme'
import { formatBoardLinkFacts } from '@/modules/board/lib/boardTransport'
import type { BatterySummary } from '@/modules/board/lib/boardSetup'

interface EditBoardSettingsProps {
  name: string
  railId?: string
  railColorId?: string
  nameSaving?: boolean
  onSaveName: (name: string) => Promise<void> | void
  odometerMeters?: number | null
  odometerLive?: boolean
  link: BoardLink | null
  linkSaving?: boolean
  keepMissingBatteryConfig: boolean
  batterySummary: BatterySummary
  boardControls?: ReactNode
  warningCounts: { active: number; dismissed: number }
  warningsAnchorRef: RefObject<View | null>
  onOpenWarnings: () => void
  faultCount: number
  faultsAnchorRef: RefObject<View | null>
  onOpenFaults: () => void
  onOpenBattery: () => void
  batteryAnchorRef: RefObject<View | null>
  appearanceAnchorRef: RefObject<View | null>
  onOpenAppearance: () => void
  onLink: () => void
  onRelink: () => void
  onUnlink: () => Promise<void> | void
  onRemove: () => void
}

export function EditBoardSettings({
  name,
  railId,
  railColorId,
  nameSaving = false,
  onSaveName,
  odometerMeters = null,
  odometerLive = false,
  link,
  linkSaving = false,
  keepMissingBatteryConfig,
  batterySummary,
  boardControls,
  warningCounts,
  warningsAnchorRef,
  onOpenWarnings,
  faultCount,
  faultsAnchorRef,
  onOpenFaults,
  onOpenBattery,
  batteryAnchorRef,
  appearanceAnchorRef,
  onOpenAppearance,
  onLink,
  onRelink,
  onUnlink,
  onRemove,
}: EditBoardSettingsProps) {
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
        <BoardNameField name={name} saving={nameSaving} onSave={onSaveName} />
        {odometerLive ? (
          <OdometerCounter meters={liveTelemetryRuntime.values.odometerM} />
        ) : odometerMeters != null ? (
          <SavedOdometerCounter meters={odometerMeters} />
        ) : null}
      </IconHero>

      <View ref={batteryAnchorRef} collapsable={false}>
        <SettingsCard>
          <BoardSettingRow
            icon={BatteryChargingIcon}
            iconColor={theme.settingsIcon.battery}
            label={keepMissingBatteryConfig ? 'Not configured' : batterySummary.title}
            value={batterySummary.value}
            hint={batterySummary.hint}
            onPress={onOpenBattery}
            testID="edit-board-battery-row"
          />
        </SettingsCard>
      </View>

      {boardControls}

      <SettingsCard>
        <SettingsRow
          icon={LinkIcon}
          iconColor={theme.settingsIcon.link}
          label="Board Link"
          hint={link ? formatBoardLinkFacts(link) : 'Not linked — probe a device to ride'}
          right={
            <View style={styles.buttonGroup}>
              {link ? (
                <>
                  <Button
                    label="Re-link"
                    variant="tune"
                    size="sm"
                    loading={linkSaving}
                    onPress={onRelink}
                    testID="edit-board-relink-button"
                  />
                  <Button
                    label="Unlink"
                    variant="destructive"
                    size="sm"
                    loading={linkSaving}
                    onPress={onUnlink}
                    testID="edit-board-unlink-button"
                  />
                </>
              ) : (
                <Button
                  label="Link"
                  variant="secondary"
                  size="sm"
                  loading={linkSaving}
                  onPress={onLink}
                  testID="edit-board-link-button"
                />
              )}
            </View>
          }
        />
      </SettingsCard>

      {warningCounts.active + warningCounts.dismissed > 0 && (
        <View ref={warningsAnchorRef} collapsable={false}>
          <SettingsCard>
            <BoardSettingRow
              icon={EngineIcon}
              iconColor={theme.status.caution.color}
              label="Warnings"
              value={formatWarningCounts(warningCounts)}
              onPress={onOpenWarnings}
              testID="edit-board-warnings-row"
            />
          </SettingsCard>
        </View>
      )}

      <View ref={faultsAnchorRef} collapsable={false}>
        <SettingsCard>
          <BoardSettingRow
            icon={WarningDiamondIcon}
            iconColor={theme.status.caution.color}
            label="VESC faults"
            value={faultCount > 0 ? `${faultCount} recorded` : 'None recorded'}
            onPress={onOpenFaults}
            testID="edit-board-faults-row"
          />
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

function formatWarningCounts({ active, dismissed }: { active: number; dismissed: number }): string {
  const parts: string[] = []
  if (active > 0) parts.push(`${active} active`)
  if (dismissed > 0) parts.push(`${dismissed} dismissed`)
  return parts.join(' · ')
}

const styles = StyleSheet.create({
  modelPreview: {
    width: 260,
    height: 150,
    alignItems: 'center',
    justifyContent: 'center',
  },
  editBadge: {
    position: 'absolute',
    right: 4,
    top: 4,
    padding: 8,
  },
  buttonGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  removeSection: {
    marginTop: 24,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
  },
  removeSectionPressed: {
    backgroundColor: interaction.pressedBg,
  },
  removeLabel: {
    color: theme.status.error.text,
    fontSize: 12,
    fontWeight: '600',
  },
})
