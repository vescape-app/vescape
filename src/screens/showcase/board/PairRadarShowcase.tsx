import { useState } from 'react'
import { useWindowDimensions } from 'react-native'
import { BluetoothSlashIcon, LockSimpleIcon } from 'phosphor-react-native'
import { useSharedValue } from 'react-native-reanimated'

import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { ChipRow, ToggleRow } from '@/components/dev/ShowcaseControls'
import { theme } from '@/constants/theme'
import { PairRadar, type RadarBoard } from '@/modules/board/components/PairRadar'

const CARD_INSET = 64

const BOARDS: RadarBoard[] = [
  { blip: { id: 'a', slot: 0, band: 'strong' }, name: 'Thor301', note: 'Added', added: true },
  { blip: { id: 'b', slot: 1, band: 'good' }, name: 'Funwheel X7', added: false },
  { blip: { id: 'c', slot: 2, band: 'weak' }, name: 'Trail build', added: false },
  { blip: { id: 'd', slot: 3, band: 'weak' }, name: 'Loaner', added: false },
  { blip: { id: 'e', slot: 4, band: 'strong' }, name: 'Little FOCer', added: false },
  { blip: { id: 'f', slot: 5, band: 'good' }, name: 'VESC GT', added: false },
]

const BLOCKED = {
  scanning: undefined,
  'bluetooth off': { icon: BluetoothSlashIcon, color: theme.palette.red.color },
  'no permission': { icon: LockSimpleIcon, color: theme.palette.amber.color },
}

export function PairRadarShowcase() {
  const { width } = useWindowDimensions()
  const [count, setCount] = useState('3')
  const [state, setState] = useState<keyof typeof BLOCKED>('scanning')
  const [others, setOthers] = useState(false)
  const progress = useSharedValue(0)
  const targetY = useSharedValue(0)

  return (
    <ShowcaseCard
      name="PairRadar"
      controls={
        <>
          <ChipRow
            label="state"
            options={Object.keys(BLOCKED)}
            selected={state}
            onSelect={(value) => setState(value as keyof typeof BLOCKED)}
          />
          <ChipRow
            label="boards"
            options={['0', '1', '3', '6']}
            selected={count}
            onSelect={setCount}
          />
          <ToggleRow label="other devices" value={others} onToggle={setOthers} />
        </>
      }
    >
      <PairRadar
        width={Math.min(width - CARD_INSET, 372)}
        boards={state === 'scanning' ? BOARDS.slice(0, Number(count)) : []}
        otherCount={others ? 9 : 0}
        blocked={BLOCKED[state]}
        pickedId={null}
        glide={{ progress, targetX: 0, targetY }}
        onPress={() => undefined}
      />
    </ShowcaseCard>
  )
}
