import { Page } from '@/components/base/Page'

import {
  ButtonShowcase,
  IconButtonExtensionShowcase,
  IconButtonShowcase,
} from '@/screens/showcase/buttons/ButtonShowcases'
import { IconHero } from '@/components/settings/IconHero'
import { SHOWCASE_ICONS } from '@/screens/showcase/showcaseIcons'

export default function ButtonsPage() {
  return (
    <Page>
      <IconHero
        icons={SHOWCASE_ICONS.buttons}
        description="Button, IconButton, IconButtonExtension."
      />
      <ButtonShowcase />
      <IconButtonShowcase />
      <IconButtonExtensionShowcase />
    </Page>
  )
}
