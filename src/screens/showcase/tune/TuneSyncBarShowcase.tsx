import { useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { ChipRow } from '@/components/dev/ShowcaseControls'
import { TuneSyncBar } from '@/modules/tune/components/TuneSyncBar'
import type { SyncBarState } from '@/modules/tune/lib/syncBarState'

const BASE: Omit<SyncBarState, 'variant'> = {
  dirtyCount: 2,
  diffCount: 0,
  diffLabels: [],
  configError: null,
}

const STATES: Record<string, SyncBarState> = {
  'save & sync': { ...BASE, variant: 'save_and_sync' },
  'save & sync, board differs': { ...BASE, variant: 'save_and_sync', diffCount: 3 },
  'save later': { ...BASE, variant: 'save_later' },
  'save, config error': {
    ...BASE,
    variant: 'save_later',
    configError: 'Timed out reading Refloat config',
  },
  'retry sync': { ...BASE, variant: 'retry_sync', pendingSyncCount: 2 },
  'differs from board': {
    ...BASE,
    variant: 'sync_with_board',
    diffCount: 5,
    diffLabels: ['Angle P', 'Rate P', 'Booster Current', 'Turn Tilt', 'ATR Strength'],
  },
  'config error': {
    ...BASE,
    variant: 'config_error',
    configError: 'Timed out reading Refloat config',
  },
  saving: { ...BASE, variant: 'saving' },
  syncing: { ...BASE, variant: 'syncing' },
}

const noop = () => {}

export function TuneSyncBarShowcase() {
  const [selected, setSelected] = useState('save & sync')
  return (
    <ShowcaseCard
      name="TuneSyncBar"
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
        <TuneSyncBar
          state={STATES[selected] ?? null}
          onSave={noop}
          onSaveAndSync={noop}
          onRetryPendingSync={noop}
          onDiscardPendingSync={noop}
          onSync={noop}
          onUpdateTune={noop}
          onDiscard={noop}
          onRetryConfig={noop}
        />
      </View>
    </ShowcaseCard>
  )
}

const styles = StyleSheet.create({
  stage: {
    height: 200,
  },
})
