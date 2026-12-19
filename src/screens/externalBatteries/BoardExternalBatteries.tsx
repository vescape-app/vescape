import { Fragment } from 'react'
import type { ExternalBattery } from 'vescape-core'

import { SettingsCard } from '@/components/settings/SettingsCard'
import { ExternalBatteryReadings } from '@/modules/battery/components/ExternalBatteryReadings'
import { ExternalBatteryRow } from '@/modules/battery/components/ExternalBatteryRow'
import { useWatchedExternalBatteries } from '@/modules/battery/hooks/useWatchedExternalBatteries'

export function BoardExternalBatteries({
  batteries,
  onOpen,
}: {
  batteries: ExternalBattery[]
  onOpen: (batteryId: string) => void
}) {
  useWatchedExternalBatteries(batteries.map((battery) => battery.id))

  return batteries.map((battery) => (
    <Fragment key={battery.id}>
      <SettingsCard>
        <ExternalBatteryRow battery={battery} onPress={() => onOpen(battery.id)} />
      </SettingsCard>
      {battery.reading ? <ExternalBatteryReadings connection={battery} empty="" /> : null}
    </Fragment>
  ))
}
