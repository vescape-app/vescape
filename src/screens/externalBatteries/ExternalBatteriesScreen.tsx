import { StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { BatteryVerticalHighIcon, PlusIcon } from 'phosphor-react-native'

import { Button } from '@/components/base/Button'
import { PageScrollView } from '@/components/base/PageScrollView'
import { Placeholder } from '@/components/base/Placeholder'
import { IconHero } from '@/components/settings/IconHero'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { theme } from '@/constants/theme'
import { useWatchedExternalBatteries } from '@/modules/battery/hooks/useWatchedExternalBatteries'
import { ExternalBatteryRow } from '@/modules/battery/components/ExternalBatteryRow'
import { savedBoardId } from '@/modules/battery/lib/externalBattery'
import { useExternalBatteryStore } from '@/modules/battery/store/externalBatteryStore'
import { useBoardStore } from '@/modules/board/store/boardStore'

export function ExternalBatteriesScreen({
  onAdd,
  onOpen,
}: {
  onAdd: () => void
  onOpen: (batteryId: string) => void
}) {
  const batteries = useExternalBatteryStore((s) => s.batteries)
  const boards = useBoardStore((s) => s.boards)
  useWatchedExternalBatteries(batteries.map((battery) => battery.id))

  return (
    <SafeAreaView style={styles.container} edges={[]}>
      <PageScrollView contentContainerStyle={styles.content}>
        <IconHero
          icon={BatteryVerticalHighIcon}
          iconColor={theme.settingsIcon.battery}
          description="Packs whose battery management system has its own Bluetooth. Vescape only reads them."
        />
        {batteries.length === 0 ? (
          <Placeholder
            icon={BatteryVerticalHighIcon}
            description="No external batteries yet. Add one to see its cell voltages."
            compact
          />
        ) : (
          <SettingsCard>
            {batteries.map((battery) => {
              const boardId = savedBoardId(battery, boards)
              return (
                <ExternalBatteryRow
                  key={battery.id}
                  battery={battery}
                  owner={boards.find((board) => board.id === boardId)?.name ?? 'Standalone'}
                  onPress={() => onOpen(battery.id)}
                />
              )
            })}
          </SettingsCard>
        )}
        <Button label="Add battery" icon={PlusIcon} onPress={onAdd} testID="external-battery-add" />
      </PageScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.neutral.bg },
  content: { padding: 16, gap: 12 },
})
