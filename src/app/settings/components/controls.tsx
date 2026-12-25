import { PageScrollView } from '@/components/base/PageScrollView'
import { StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { AlertPresetControlShowcase } from '@/screens/showcase/controls/AlertPresetControlShowcase'
import { BoardLightsShowcase } from '@/screens/showcase/controls/BoardLightsShowcase'
import {
  FloatingBarShowcase,
  NavigationTopBarShowcase,
  PrevNextSelectorShowcase,
  SegmentedToggleShowcase,
} from '@/screens/showcase/controls/ButtonShowcases'
import { ExpandableCircleMenuShowcase } from '@/screens/showcase/controls/ExpandableCircleMenuShowcase'
import { HintBubbleShowcase } from '@/screens/showcase/controls/HintBubbleShowcase'
import { MetricAlertsShowcase } from '@/screens/showcase/controls/MetricAlertsShowcase'
import { RadioIndicatorShowcase } from '@/screens/showcase/controls/RadioIndicatorShowcase'
import { SwipeTabPagerShowcase } from '@/screens/showcase/controls/SwipeTabPagerShowcase'
import { SwitchShowcase } from '@/screens/showcase/controls/SwitchShowcase'
import { ZonePillsShowcase } from '@/screens/showcase/controls/ZonePillsShowcase'
import { IconHero } from '@/components/settings/IconHero'
import { theme } from '@/constants/theme'
import { SHOWCASE_ICONS } from '@/screens/showcase/showcaseIcons'

export default function ControlsPage() {
  return (
    <SafeAreaView style={styles.container} edges={[]}>
      <PageScrollView contentContainerStyle={styles.content}>
        <IconHero
          icons={SHOWCASE_ICONS.controls}
          description="Switch, RadioIndicator, ExpandableCircleMenu, FloatingBar, PrevNextSelector, SegmentedToggle, PillSelector, AlertPresetControl, MetricAlerts, HintBubble."
        />
        <SwitchShowcase />
        <BoardLightsShowcase />
        <RadioIndicatorShowcase />
        <AlertPresetControlShowcase />
        <MetricAlertsShowcase />
        <NavigationTopBarShowcase />
        <FloatingBarShowcase />
        <PrevNextSelectorShowcase />
        <SegmentedToggleShowcase />
        <ZonePillsShowcase />
        <SwipeTabPagerShowcase />
        <ExpandableCircleMenuShowcase />
        <HintBubbleShowcase />
      </PageScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.neutral.bg },
  content: { padding: 12, gap: 12, paddingBottom: 40 },
})
