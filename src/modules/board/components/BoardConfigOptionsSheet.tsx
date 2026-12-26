import { StyleSheet, View } from 'react-native'
import {
  ArrowCounterClockwiseIcon,
  BracketsCurlyIcon,
  DownloadSimpleIcon,
  EyeSlashIcon,
  UploadSimpleIcon,
} from 'phosphor-react-native'

import { Button } from '@/components/base/Button'
import { IconButton } from '@/components/base/IconButton'
import { InlineError } from '@/components/base/InlineError'
import { Placeholder } from '@/components/base/Placeholder'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { SettingsRow } from '@/components/settings/SettingsRow'
import { SettingsSectionTitle } from '@/components/settings/SettingsSectionTitle'
import { useBoardStore } from '@/modules/board/store/boardStore'
import { theme } from '@/constants/theme'
import { useAsyncAction } from '@/hooks/useAsyncAction'

interface BoardConfigOptionsSheetViewProps {
  ignoredFields: string[]
  fieldLabels: Record<string, string>
  error?: string | null
  canTransferXml?: boolean
  onOpenRawConfig: () => void
  onExportXml?: () => void
  onImportXml?: () => void
  onRestoreField: (fieldId: string) => void
  onRestoreAll: () => void
}

export function BoardConfigOptionsSheetView({
  ignoredFields,
  fieldLabels,
  error,
  canTransferXml = false,
  onOpenRawConfig,
  onExportXml,
  onImportXml,
  onRestoreField,
  onRestoreAll,
}: BoardConfigOptionsSheetViewProps) {
  return (
    <View style={styles.content}>
      <SettingsCard>
        <SettingsRow
          icon={BracketsCurlyIcon}
          iconColor={theme.palette.sky.color}
          label="Raw board config"
          hint="Inspect decoded Refloat and MCCONF values"
          onPress={onOpenRawConfig}
        />
        {onExportXml ? (
          <SettingsRow
            icon={UploadSimpleIcon}
            iconColor={theme.palette.sky.color}
            label="Export VESC XML"
            hint={
              canTransferXml
                ? 'Share current config in VESC Tool XML format'
                : 'Connect this board to export config'
            }
            onPress={canTransferXml ? onExportXml : undefined}
          />
        ) : null}
        {onImportXml ? (
          <SettingsRow
            icon={DownloadSimpleIcon}
            iconColor={theme.palette.sky.color}
            label="Import VESC XML"
            hint={
              canTransferXml
                ? 'Load settings from a VESC Tool XML file'
                : 'Connect this board to import config'
            }
            onPress={canTransferXml ? onImportXml : undefined}
          />
        ) : null}
      </SettingsCard>

      <SettingsSectionTitle>Ignored change notices</SettingsSectionTitle>

      {ignoredFields.length === 0 ? (
        <View style={styles.empty}>
          <Placeholder
            icon={EyeSlashIcon}
            title="No ignored fields"
            description="Tap the ignore icon on a field in a config change notice to silence future alerts for it."
          />
        </View>
      ) : (
        <>
          <SettingsCard>
            {ignoredFields.map((fieldId) => {
              const label = fieldLabels[fieldId] ?? fieldId
              return (
                <SettingsRow
                  key={fieldId}
                  icon={EyeSlashIcon}
                  label={label}
                  hint={label !== fieldId ? fieldId : undefined}
                  right={
                    <IconButton
                      icon={ArrowCounterClockwiseIcon}
                      size="sm"
                      accessibilityLabel={`Stop ignoring ${label}`}
                      testID={`restore-config-change-${fieldId}`}
                      onPress={() => onRestoreField(fieldId)}
                    />
                  }
                />
              )
            })}
          </SettingsCard>
          {ignoredFields.length > 1 ? (
            <Button
              label="Restore all"
              variant="secondary"
              testID="restore-all-config-changes"
              onPress={onRestoreAll}
            />
          ) : null}
        </>
      )}

      <InlineError message={error} />
    </View>
  )
}

interface BoardConfigOptionsSheetProps {
  boardId: string
  fieldLabels: Record<string, string>
  canTransferXml?: boolean
  onOpenRawConfig: () => void
  onExportXml?: () => void
  onImportXml?: () => void
}

export function BoardConfigOptionsSheet({
  boardId,
  fieldLabels,
  canTransferXml,
  onOpenRawConfig,
  onExportXml,
  onImportXml,
}: BoardConfigOptionsSheetProps) {
  const { run, error } = useAsyncAction<string>()
  const ignoredFields = useBoardStore(
    (s) => s.boards.find((b) => b.id === boardId)?.ignoredConfigChangeFields ?? EMPTY_FIELDS,
  )
  const setConfigChangeFieldIgnored = useBoardStore((s) => s.setConfigChangeFieldIgnored)
  const clearIgnoredConfigChangeFields = useBoardStore((s) => s.clearIgnoredConfigChangeFields)

  return (
    <BoardConfigOptionsSheetView
      ignoredFields={ignoredFields}
      fieldLabels={fieldLabels}
      error={error}
      canTransferXml={canTransferXml}
      onOpenRawConfig={onOpenRawConfig}
      onExportXml={onExportXml}
      onImportXml={onImportXml}
      onRestoreField={(fieldId) =>
        void run(
          () => setConfigChangeFieldIgnored(boardId, fieldId, false),
          'Ignored fields could not be updated.',
          fieldId,
        )
      }
      onRestoreAll={() =>
        void run(
          () => clearIgnoredConfigChangeFields(boardId),
          'Ignored fields could not be cleared.',
          'all',
        )
      }
    />
  )
}

const EMPTY_FIELDS: string[] = []

const styles = StyleSheet.create({
  content: {
    gap: 10,
  },
  empty: {
    paddingVertical: 8,
  },
})
