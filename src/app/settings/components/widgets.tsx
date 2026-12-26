import { Page } from '@/components/base/Page'

import { IconHero } from '@/components/settings/IconHero'
import {
  ExpandingWidgetShowcase,
  DialWidgetShowcase,
} from '@/screens/showcase/widgets/DisplayWidgetShowcases'
import { RideTogetherRosterShowcase } from '@/screens/showcase/rideTogether/RideTogetherRosterShowcase'
import { PublicRideSelectorShowcase } from '@/screens/showcase/rideTogether/PublicRideSelectorShowcase'
import { UnderlineTabsShowcase } from '@/screens/showcase/widgets/UnderlineTabsShowcase'
import { SHOWCASE_ICONS } from '@/screens/showcase/showcaseIcons'

export default function WidgetsPage() {
  return (
    <Page>
      <IconHero
        icons={SHOWCASE_ICONS.widgets}
        description="ExpandingWidget, DialWidget, UnderlineTabs, RosterList, PublicRideSelector."
      />
      <ExpandingWidgetShowcase />
      <DialWidgetShowcase />
      <UnderlineTabsShowcase />
      <RideTogetherRosterShowcase />
      <PublicRideSelectorShowcase />
    </Page>
  )
}
