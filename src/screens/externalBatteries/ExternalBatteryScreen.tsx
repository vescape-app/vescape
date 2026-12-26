import { useState } from 'react'
import { StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { BluetoothIcon, ExportIcon, PencilSimpleIcon, TrashIcon } from 'phosphor-react-native'
import { deleteExternalBattery, updateExternalBattery } from 'vescape-core'

import { Button } from '@/components/base/Button'
import { InlineError } from '@/components/base/InlineError'
import { PageScrollView } from '@/components/base/PageScrollView'
import { Text } from '@/components/base/Text'
import { ConfirmModal } from '@/components/modals/ConfirmModal'
import { TextPromptModal } from '@/components/modals/TextPromptModal'
import { IconHero } from '@/components/settings/IconHero'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { SettingsRow } from '@/components/settings/SettingsRow'
import { SettingsSectionTitle } from '@/components/settings/SettingsSectionTitle'
import { theme } from '@/constants/theme'
import { ExternalBatteryReadings } from '@/modules/battery/components/ExternalBatteryReadings'
import { useWatchedExternalBatteries } from '@/modules/battery/hooks/useWatchedExternalBatteries'
import { externalBatteryStatus, savedBoardId } from '@/modules/battery/lib/externalBattery'
import { useExternalBatteryStore } from '@/modules/battery/store/externalBatteryStore'
import { useBoardStore } from '@/modules/board/store/boardStore'
import { useShareEventLog } from '@/modules/diagnostics/hooks/useShareEventLog'
import { installedAppVersion } from '@/modules/profile/lib/installedAppVersion'
import { BoardChoice } from '@/screens/externalBatteries/BoardChoice'
import { BATTERY_ICONS } from '@/screens/externalBatteries/batteryIcons'
import { EmptyState } from '@/components/base/EmptyState'
import { useAsyncAction } from '@/hooks/useAsyncAction'

const SAVE_FAILED = 'The change could not be saved. Try again.'

export function ExternalBatteryScreen({
  batteryId,
  onFind,
  onDeleted,
}: {
  batteryId: string
  onFind: () => void
  onDeleted: () => void
}) {
  const battery = useExternalBatteryStore((s) => s.batteries.find((b) => b.id === batteryId))
  const boards = useBoardStore((s) => s.boards)
  const [renaming, setRenaming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const { run, pending: busy, error, clearError } = useAsyncAction()
  const { share, sharing, shareError } = useShareEventLog(installedAppVersion())
  useWatchedExternalBatteries([batteryId])

  if (!battery) {
    return deleting ? null : (
      <SafeAreaView style={styles.container} edges={[]}>
        <EmptyState
          icons={BATTERY_ICONS}
          title="Battery not found"
          description="This battery was deleted, possibly on another phone."
        />
      </SafeAreaView>
    )
  }

  const status = externalBatteryStatus(battery)
  const boardId = savedBoardId(battery, boards)

  const show = (setVisible: (visible: boolean) => void, visible: boolean) => {
    clearError()
    setVisible(visible)
  }

  const write = async (action: () => Promise<boolean>, onDone?: () => void) => {
    if (await run(action, SAVE_FAILED)) onDone?.()
  }

  return (
    <SafeAreaView style={styles.container} edges={[]}>
      <PageScrollView contentContainerStyle={styles.content}>
        <IconHero
          icons={BATTERY_ICONS}
          title={battery.name}
          description={[battery.typeLabel ?? battery.type, status.label].join(' · ')}
        />
        <ExternalBatteryReadings
          connection={battery}
          empty={status.detail ?? 'Waiting for the first cell reading.'}
        />
        {battery.typeLabel !== null && !battery.linked ? (
          <Button
            label="Find this battery"
            icon={BluetoothIcon}
            onPress={onFind}
            testID="external-battery-find"
          />
        ) : null}

        <SettingsSectionTitle>Board</SettingsSectionTitle>
        <BoardChoice
          boardId={boardId}
          disabled={busy}
          onChange={(next) =>
            void write(() => updateExternalBattery(battery.id, battery.name, next))
          }
        />
        <Text style={styles.hint}>
          {boardId
            ? 'Connects while this board is connected, or while this screen is open.'
            : 'Connects only while this screen is open.'}
        </Text>

        <SettingsSectionTitle>Manage</SettingsSectionTitle>
        <SettingsCard>
          <SettingsRow
            icon={PencilSimpleIcon}
            label="Rename"
            hint={battery.name}
            onPress={() => show(setRenaming, true)}
            testID="external-battery-rename"
          />
          <SettingsRow
            icon={ExportIcon}
            label="Share event log"
            hint={shareError ?? 'Send it to us when this battery has connection problems.'}
            onPress={sharing ? undefined : () => void share()}
            testID="external-battery-share-log"
          />
          <SettingsRow
            icon={TrashIcon}
            iconColor={theme.status.error.text}
            label="Delete battery"
            onPress={() => show(setDeleting, true)}
            testID="external-battery-delete"
          />
        </SettingsCard>
        <InlineError message={renaming || deleting ? null : error} align="center" />
      </PageScrollView>
      <TextPromptModal
        visible={renaming}
        title="Rename battery"
        placeholder="Battery name"
        initialValue={battery.name}
        confirmLabel="Save"
        loading={busy}
        error={error}
        onConfirm={(name) =>
          void write(
            () => updateExternalBattery(battery.id, name, battery.boardId),
            () => setRenaming(false),
          )
        }
        onRequestClose={() => show(setRenaming, false)}
      />
      <ConfirmModal
        visible={deleting}
        title="Delete battery"
        message={`${battery.name} is removed from every phone you sync with.`}
        confirmLabel="Delete"
        destructive
        loading={busy}
        error={error}
        onConfirm={() => write(() => deleteExternalBattery(battery.id), onDeleted)}
        onCancel={() => show(setDeleting, false)}
      />
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.neutral.bg },
  content: { padding: 16, gap: 12, paddingBottom: 40 },
  hint: { color: theme.neutral.textMuted, fontSize: 12, lineHeight: 17, textAlign: 'center' },
})
