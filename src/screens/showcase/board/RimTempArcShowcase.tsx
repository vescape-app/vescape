import { useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { useSharedValue } from 'react-native-reanimated'

import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { ChipRow } from '@/components/dev/ShowcaseControls'
import { RimTempArc } from '@/modules/board/components/RimTempArc'
import { telemetry } from '@/modules/board/constants/telemetry'

export function RimTempArcShowcase() {
  const [temp, setTemp] = useState('45')
  const [radius, setRadius] = useState('72')
  const motorTemp = useSharedValue<number | null>(null)
  const controllerTemp = useSharedValue<number | null>(null)

  useEffect(() => {
    motorTemp.value = temp === 'none' ? null : Number(temp)
    controllerTemp.value = temp === 'none' ? null : Number(temp) * 0.6
  }, [controllerTemp, motorTemp, temp])

  return (
    <ShowcaseCard
      name="RimTempArc"
      controls={
        <>
          <ChipRow
            label="motor temp"
            options={['none', '5', '30', '45', '65', '90']}
            selected={temp}
            onSelect={setTemp}
          />
          <ChipRow label="radius" options={['72', '60']} selected={radius} onSelect={setRadius} />
        </>
      }
    >
      <View style={styles.rimArcRow}>
        <RimTempArc
          side="left"
          label="Motor"
          metric={telemetry.motorTemp}
          value={motorTemp}
          radius={Number(radius)}
        />
        <RimTempArc
          side="right"
          label="Ctrl"
          metric={telemetry.controllerTemp}
          value={controllerTemp}
          radius={Number(radius)}
        />
      </View>
    </ShowcaseCard>
  )
}

const styles = StyleSheet.create({
  rimArcRow: { flexDirection: 'row', justifyContent: 'space-between', alignSelf: 'stretch' },
})
