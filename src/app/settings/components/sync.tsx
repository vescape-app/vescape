import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { PageScrollView } from '@/components/base/PageScrollView'
import { Text } from '@/components/base/Text'
import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { ChipRow } from '@/components/dev/ShowcaseControls'
import { IconHero } from '@/components/settings/IconHero'
import { SettingsSectionTitle } from '@/components/settings/SettingsSectionTitle'
import { theme } from '@/constants/theme'
import { SyncDeleteForm } from '@/modules/profile/components/SyncDeleteForm'
import { SyncStatusPanel } from '@/modules/profile/components/SyncStatusPanel'
import { syncStatusSamples } from '@/modules/profile/lib/syncStatusSamples'
import type { SyncProblemAction } from '@/modules/profile/lib/syncRoute'
import { SHOWCASE_ICONS } from '@/screens/showcase/showcaseIcons'

export default function SyncShowcase() {
  const [nowMs] = useState(Date.now)
  const samples = syncStatusSamples(nowMs)
  const [selected, setSelected] = useState(samples[0]?.name ?? '')
  const [running, setRunning] = useState<SyncProblemAction | null>(null)
  const current = samples.find((sample) => sample.name === selected) ?? samples[0]

  const press = (action: SyncProblemAction) => {
    setRunning(action)
    setTimeout(() => setRunning(null), 1200)
  }

  return (
    <SafeAreaView style={styles.container} edges={[]}>
      <PageScrollView contentContainerStyle={styles.content}>
        <IconHero
          icons={SHOWCASE_ICONS.sync}
          description="Every state native sync reports, drawn by the Sync page's route and problem card."
        />
        {current ? (
          <ShowcaseCard
            name="SyncStatusPanel"
            controls={
              <ChipRow
                label="state"
                options={samples.map((sample) => sample.name)}
                selected={current.name}
                onSelect={setSelected}
              />
            }
          >
            <SyncStatusPanel
              signedIn={current.signedIn}
              status={current.status}
              nowMs={nowMs}
              runningAction={running}
              onAction={press}
            />
          </ShowcaseCard>
        ) : null}

        <ShowcaseCard name="SyncDeleteForm">
          <SyncDeleteForm onDelete={() => setSelected('Deleting the server copy')} />
        </ShowcaseCard>

        <SettingsSectionTitle>{`All ${samples.length} states`}</SettingsSectionTitle>
        {samples.map((sample) => (
          <View key={sample.name} style={styles.sample}>
            <Text style={styles.caption}>{sample.name}</Text>
            <SyncStatusPanel
              signedIn={sample.signedIn}
              status={sample.status}
              nowMs={nowMs}
              onAction={() => undefined}
            />
          </View>
        ))}
      </PageScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.neutral.bg },
  content: { padding: 12, gap: 12, paddingBottom: 40 },
  sample: {
    gap: 8,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: theme.neutral.border,
  },
  caption: {
    color: theme.neutral.textMuted,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
})
