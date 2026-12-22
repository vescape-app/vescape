import { useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { ChipRow } from '@/components/dev/ShowcaseControls'
import { BoardConfigPendingBar } from '@/screens/board-config/BoardConfigSchemaParts'

const STATES = {
  'one change': { pendingCount: 1, riskyPendingCount: 0 },
  'safety-sensitive': { pendingCount: 12, riskyPendingCount: 3 },
  disconnected: { pendingCount: 2, riskyPendingCount: 0, reviewDisabled: true },
} as const

export function BoardConfigPendingBarShowcase() {
  const [selected, setSelected] = useState<string>('one change')
  return (
    <ShowcaseCard
      name="BoardConfigPendingBar"
      controls={
        <ChipRow
          label="state"
          options={Object.keys(STATES)}
          selected={selected}
          onSelect={setSelected}
        />
      }
    >
      <View style={styles.stage}>
        <BoardConfigPendingBar
          {...STATES[selected as keyof typeof STATES]}
          saving={false}
          onDiscard={() => {}}
          onReview={() => {}}
        />
      </View>
    </ShowcaseCard>
  )
}

const styles = StyleSheet.create({
  stage: {
    height: 130,
  },
})
