import { PageScrollView } from '@/components/base/PageScrollView'
import { StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { SwatchesIcon } from 'phosphor-react-native'

import { AlertPresetControlShowcase } from '@/screens/showcase/controls/AlertPresetControlShowcase'
import {
  FloatingActionPillShowcase,
  FloatingBarShowcase,
  NavigationTopBarShowcase,
  PrevNextSelectorShowcase,
  SegmentedToggleShowcase,
} from '@/screens/showcase/controls/ButtonShowcases'
import { ExpandableCircleMenuShowcase } from '@/screens/showcase/controls/ExpandableCircleMenuShowcase'
import { MetricAlertsShowcase } from '@/screens/showcase/controls/MetricAlertsShowcase'
import { RadioIndicatorShowcase } from '@/screens/showcase/controls/RadioIndicatorShowcase'
import { SwipeTabPagerShowcase } from '@/screens/showcase/controls/SwipeTabPagerShowcase'
import { SwitchShowcase } from '@/screens/showcase/controls/SwitchShowcase'
import { UnderlineTabsShowcase } from '@/screens/showcase/controls/UnderlineTabsShowcase'
import { ZonePillsShowcase } from '@/screens/showcase/controls/ZonePillsShowcase'
import { IconHero } from '@/components/settings/IconHero'
import { theme } from '@/constants/theme'

export default function ControlsPage() {
  return (
    <SafeAreaView style={styles.container} edges={[]}>
      <PageScrollView contentContainerStyle={styles.content}>
        <IconHero
          icon={SwatchesIcon}
          description="Switch, RadioIndicator, ExpandableCircleMenu, FloatingBar, PrevNextSelector, SegmentedToggle, UnderlineTabs, PillSelector, AlertPresetControl, MetricAlerts."
        />
        <SwitchShowcase />
        <RadioIndicatorShowcase />
        <AlertPresetControlShowcase />
        <MetricAlertsShowcase />
        <NavigationTopBarShowcase />
        <FloatingBarShowcase />
        <FloatingActionPillShowcase />
        <PrevNextSelectorShowcase />
        <SegmentedToggleShowcase />
        <UnderlineTabsShowcase />
        <ZonePillsShowcase />
        <SwipeTabPagerShowcase />
        <ExpandableCircleMenuShowcase />
      </PageScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.neutral.bg },
  content: { padding: 12, gap: 12, paddingBottom: 40 },
})
