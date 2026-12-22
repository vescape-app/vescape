import { PageScrollView } from '@/components/base/PageScrollView'
import { StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { IconHero } from '@/components/settings/IconHero'
import { theme } from '@/constants/theme'
import {
  CanvasWidgetShowcase,
  ExpandingWidgetShowcase,
  DialWidgetShowcase,
  SwitchWidgetShowcase,
} from '@/screens/showcase/widgets/DisplayWidgetShowcases'
import {
  InputWidgetShowcase,
  LinkWidgetShowcase,
  SelectWidgetShowcase,
  StepperWidgetShowcase,
} from '@/screens/showcase/widgets/InputWidgetShowcases'
import { RideTogetherRosterShowcase } from '@/screens/showcase/rideTogether/RideTogetherRosterShowcase'
import { PublicRideSelectorShowcase } from '@/screens/showcase/rideTogether/PublicRideSelectorShowcase'
import { UnderlineTabsShowcase } from '@/screens/showcase/widgets/UnderlineTabsShowcase'
import { SHOWCASE_ICONS } from '@/screens/showcase/showcaseIcons'

export default function WidgetsPage() {
  return (
    <SafeAreaView style={styles.container} edges={[]}>
      <PageScrollView contentContainerStyle={styles.content}>
        <IconHero
          icons={SHOWCASE_ICONS.widgets}
          description="Reusable dashboard widgets with full, half and square footprints where each control supports them."
        />
        <InputWidgetShowcase />
        <LinkWidgetShowcase />
        <SelectWidgetShowcase />
        <StepperWidgetShowcase />
        <ExpandingWidgetShowcase />
        <SwitchWidgetShowcase />
        <DialWidgetShowcase />
        <CanvasWidgetShowcase />
        <UnderlineTabsShowcase />
        <RideTogetherRosterShowcase />
        <PublicRideSelectorShowcase />
      </PageScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.neutral.bg },
  content: { padding: 12, gap: 12, paddingBottom: 40 },
})
