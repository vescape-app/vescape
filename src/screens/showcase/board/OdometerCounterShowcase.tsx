import { useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { useSharedValue } from 'react-native-reanimated'

import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { ChipRow, ToggleRow } from '@/components/dev/ShowcaseControls'
import { OdometerCounter } from '@/modules/board/components/OdometerCounter'

const TICK_MS = 50
const START_M = {
  '1 234.44 km': 1_234_440,
  '9 999.98 km': 9_999_980,
  'parked x.xx5': 1_234_445,
}
type Start = keyof typeof START_M
const SPEEDS_KMH = { '30 km/h': 30, '120 km/h ×10': 1_200, '1 000 km/h ×10': 10_000 }
type Speed = keyof typeof SPEEDS_KMH

export function OdometerCounterShowcase() {
  const [riding, setRiding] = useState(true)
  const [available, setAvailable] = useState(true)
  const [start, setStart] = useState<Start>('1 234.44 km')
  const [speed, setSpeed] = useState<Speed>('120 km/h ×10')
  const meters = useSharedValue<number | null>(START_M[start])

  useEffect(() => {
    meters.set(available ? START_M[start] : null)
  }, [available, start, meters])

  useEffect(() => {
    if (!riding || !available) return
    const metersPerTick = (SPEEDS_KMH[speed] / 3.6) * (TICK_MS / 1000)
    const id = setInterval(() => meters.set((m) => (m == null ? m : m + metersPerTick)), TICK_MS)
    return () => clearInterval(id)
  }, [riding, available, speed, meters])

  return (
    <ShowcaseCard
      name="OdometerCounter"
      controls={
        <>
          <ToggleRow label="riding" value={riding} onToggle={setRiding} />
          <ToggleRow label="board reports odometer" value={available} onToggle={setAvailable} />
          <ChipRow
            label="start"
            options={Object.keys(START_M)}
            selected={start}
            onSelect={(v) => setStart(v as Start)}
          />
          <ChipRow
            label="speed"
            options={Object.keys(SPEEDS_KMH)}
            selected={speed}
            onSelect={(v) => setSpeed(v as Speed)}
          />
        </>
      }
    >
      <View style={styles.stage}>
        <OdometerCounter meters={meters} />
      </View>
    </ShowcaseCard>
  )
}

const styles = StyleSheet.create({
  stage: { minHeight: 24, alignItems: 'center', justifyContent: 'center' },
})
