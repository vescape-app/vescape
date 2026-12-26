import { Page } from '@/components/base/Page'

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
import { ZonePillsShowcase } from '@/screens/showcase/controls/ZonePillsShowcase'
import { IconHero } from '@/components/settings/IconHero'
import { SHOWCASE_ICONS } from '@/screens/showcase/showcaseIcons'

export default function ControlsPage() {
  return (
    <Page>
      <IconHero
        icons={SHOWCASE_ICONS.controls}
        description="Switch, RadioIndicator, ExpandableCircleMenu, FloatingBar, PrevNextSelector, SegmentedToggle, PillSelector, AlertPresetControl, MetricAlerts."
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
      <ZonePillsShowcase />
      <SwipeTabPagerShowcase />
      <ExpandableCircleMenuShowcase />
    </Page>
  )
}
