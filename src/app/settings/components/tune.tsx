import { PageScrollView } from '@/components/base/PageScrollView'
import { Text } from '@/components/base/Text'
import { useState } from 'react'
import { PinnedTuneControl } from '@/modules/tune/components/PinnedTuneControl'
import { TuneProfileSelectCard } from '@/modules/tune/components/TuneProfileSelectCard'
import {
  tuneProfileColorTheme,
  tuneProfileIconComponent,
} from '@/modules/tune/components/TuneProfileMetadataModal'
import { PillSelector, PillSelectorItem } from '@/components/controls/PillSelector'
import { ChipRow } from '@/components/dev/ShowcaseControls'
import { StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { IconHero } from '@/components/settings/IconHero'
import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { theme } from '@/constants/theme'
import {
  AlertPercentageRulerDialShowcase,
  CompactRulerDialShowcase,
  GeigerAlertRulerDialShowcase,
  RulerDialShowcase,
} from '@/screens/showcase/tune/RulerDialShowcases'
import {
  BasicSliderCellShowcase,
  ManualTuneEditorShowcase,
  TuneProfileMetadataModalShowcase,
  TunePreviewShowcase,
  UnsupportedTunePreviewShowcase,
} from '@/screens/showcase/tune/TunePreviewShowcases'
import { TuneSyncBarShowcase } from '@/screens/showcase/tune/TuneSyncBarShowcase'
import { SHOWCASE_ICONS } from '@/screens/showcase/showcaseIcons'

export default function TunePage() {
  const [selected, setSelected] = useState('Main')
  const [color, setColor] = useState('purple')
  const [tabCount, setTabCount] = useState('2')
  const profiles = [
    { id: 'Main', name: 'Main', icon: 'faders', color },
    { id: 'Flow', name: 'Flow', icon: 'wave-sine', color: 'green' },
    ...Array.from({ length: Number(tabCount) - 2 }, (_, index) => {
      const name = `Extra ${index + 1}`
      return { id: name, name, icon: 'faders', color }
    }),
  ]
  return (
    <SafeAreaView style={styles.container} edges={[]}>
      <PageScrollView contentContainerStyle={styles.content}>
        <IconHero
          icons={SHOWCASE_ICONS.tune}
          description="RulerDial, BasicSliderCell, Tune Preview, Movement Board Test, TuneSyncBar, TuneGroupGrid."
        />
        <ChipRow
          label="Tune color"
          options={['purple', 'green', 'orange', 'cyan']}
          selected={color}
          onSelect={setColor}
        />
        <ChipRow
          label="Profile count"
          options={['2', '4', '8']}
          selected={tabCount}
          onSelect={setTabCount}
        />
        <Text style={{ color: theme.neutral.textMuted, fontSize: 12 }}>
          Preview · illustrative stats
        </Text>
        <TuneProfileSelectCard
          title
          activeProfile={{
            name: selected,
            icon: selected === 'Flow' ? 'waves' : undefined,
            color: selected === 'Flow' ? 'green' : color,
          }}
          onEdit={() => {}}
          stats={
            selected === 'Flow'
              ? { aggression: 2, turning: 4, atr: 3 }
              : { aggression: 4, turning: 3, atr: 2 }
          }
        >
          <PillSelector
            size="lg"
            activeId={selected}
            contained
            fitContent
            variant="lightTabs"
            style={{ marginHorizontal: 0 }}
          >
            {profiles.map((profile) => (
              <PillSelectorItem
                key={profile.id}
                id={profile.id}
                label={profile.name}
                icon={tuneProfileIconComponent(profile.icon)}
                color={tuneProfileColorTheme(profile.color)}
                onPress={() => setSelected(profile.id)}
              />
            ))}
          </PillSelector>
        </TuneProfileSelectCard>
        <TuneProfileSelectCard title activeProfile={null} onEdit={() => {}} />
        <ShowcaseCard name="Pinned Tune">
          <PinnedTuneControl
            size={54}
            profiles={profiles}
            activeProfileId={selected}
            onSelectProfile={setSelected}
          />
        </ShowcaseCard>
        <ManualTuneEditorShowcase />
        <RulerDialShowcase />
        <CompactRulerDialShowcase />
        <AlertPercentageRulerDialShowcase />
        <GeigerAlertRulerDialShowcase />
        <BasicSliderCellShowcase />
        <TuneSyncBarShowcase />
        <TuneProfileMetadataModalShowcase />
        <TunePreviewShowcase />
        <UnsupportedTunePreviewShowcase />
      </PageScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.neutral.bg },
  content: { padding: 12, gap: 12, paddingBottom: 40 },
})
