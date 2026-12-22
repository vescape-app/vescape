import { CollectionPage } from '@/components/settings/CollectionPage'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { useWatchedExternalBatteries } from '@/modules/battery/hooks/useWatchedExternalBatteries'
import { ExternalBatteryRow } from '@/modules/battery/components/ExternalBatteryRow'
import { savedBoardId } from '@/modules/battery/lib/externalBattery'
import { useExternalBatteryStore } from '@/modules/battery/store/externalBatteryStore'
import { useBoardStore } from '@/modules/board/store/boardStore'
import { BATTERY_ICONS } from '@/screens/externalBatteries/batteryIcons'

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
    <CollectionPage
      icons={BATTERY_ICONS}
      emptyTitle="See inside your battery"
      emptyDescription="If your pack's battery management system has its own Bluetooth, Vescape can read every cell voltage straight from it."
      description="Vescape only reads your packs."
      addLabel="Add battery"
      addTestID="external-battery-add"
      onAdd={onAdd}
      empty={batteries.length === 0}
    >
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
    </CollectionPage>
  )
}
