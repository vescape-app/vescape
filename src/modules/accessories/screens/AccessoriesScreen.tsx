import { useFocusEffect } from 'expo-router'

import { CollectionPage } from '@/components/settings/CollectionPage'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { AccessoryRow } from '@/modules/accessories/components/AccessoryRow'
import { accessoryNeedsSetup, useAccessoryStore } from '@/modules/accessories/store/accessoryStore'
import { ACCESSORY_ICONS } from '@/modules/accessories/constants/accessoryIcon'

export function AccessoriesScreen({
  onAddAccessory,
  onOpenAccessory,
}: {
  onAddAccessory: () => void
  onOpenAccessory: (accessoryId: string) => void
}) {
  const accessories = useAccessoryStore((s) => s.accessories)
  const sync = useAccessoryStore((s) => s.sync)
  useFocusEffect(sync)

  return (
    <CollectionPage
      icons={ACCESSORY_ICONS}
      emptyTitle="Give your board extra senses"
      emptyDescription="Add a ground clearance sensor or a brake light once, and Vescape connects to it every ride."
      description="Vescape connects to them on its own."
      addLabel="Add accessory"
      addTestID="accessory-add"
      onAdd={onAddAccessory}
      empty={accessories.length === 0}
    >
      <SettingsCard>
        {accessories.map((accessory) => (
          <AccessoryRow
            key={accessory.accessoryId}
            name={accessory.name}
            detail={`v${accessory.firmwareVersion}`}
            phase={accessory.phase}
            needsSetup={accessoryNeedsSetup(accessory)}
            onPress={() => onOpenAccessory(accessory.accessoryId)}
          />
        ))}
      </SettingsCard>
    </CollectionPage>
  )
}
