import { useState } from 'react'

import { DeviceRow } from '@/components/base/DeviceRow'
import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { ChipRow, ToggleRow } from '@/components/dev/ShowcaseControls'
import { OnewheelIcon } from '@/components/icons/OnewheelIcon'
import { theme } from '@/constants/theme'

export function DeviceRowShowcase() {
  const [rssi, setRssi] = useState('-65')
  const [added, setAdded] = useState(false)

  return (
    <ShowcaseCard
      name="DeviceRow"
      controls={
        <>
          <ChipRow
            label="rssi"
            options={['-45', '-65', '-80']}
            selected={rssi}
            onSelect={setRssi}
          />
          <ToggleRow label="note" value={added} onToggle={setAdded} />
        </>
      }
    >
      <DeviceRow
        id="AA:BB:CC:DD:EE:FF"
        icon={OnewheelIcon}
        accent={theme.palette.sky.color}
        name="VESC Onewheel"
        note={added ? 'Added: Trail board' : undefined}
        rssi={Number(rssi)}
        onPress={() => {}}
      />
    </ShowcaseCard>
  )
}
