import { Page } from '@/components/base/Page'

import { IconHero } from '@/components/settings/IconHero'
import {
  EdgeDrawerGrowingContentShowcase,
  EdgeDrawerLateRowsShowcase,
  EdgeDrawerLongContentShowcase,
  EdgeDrawerPositionShowcase,
  EdgeDrawerResizeShowcase,
  EdgeDrawerVirtualizedShowcase,
  OverlayHandoffShowcase,
} from '@/screens/showcase/modals/DrawerShowcases'
import { SHOWCASE_ICONS } from '@/screens/showcase/showcaseIcons'

export default function DrawersPage() {
  return (
    <Page>
      <IconHero
        icons={SHOWCASE_ICONS.drawers}
        description="Edge drawers blur the screen behind them on iOS and Android 12+. Drag to dismiss to see the blur fade with the drawer. Older Android versions keep the tinted backdrop."
      />
      <EdgeDrawerResizeShowcase edge="bottom" />
      <EdgeDrawerResizeShowcase edge="top" />
      <EdgeDrawerPositionShowcase
        edge="top"
        name="EdgeDrawer: top edge"
        description="Always opens from the top. The complete drawer follows an upward drag."
      />
      <EdgeDrawerPositionShowcase
        edge="bottom"
        name="EdgeDrawer: bottom edge"
        description="Always opens from the bottom. The complete drawer follows a downward drag."
      />
      <EdgeDrawerLongContentShowcase />
      <EdgeDrawerVirtualizedShowcase />
      <EdgeDrawerLateRowsShowcase />
      <EdgeDrawerGrowingContentShowcase />
      <OverlayHandoffShowcase />
    </Page>
  )
}
