import { Page } from '@/components/base/Page'

import { IconHero } from '@/components/settings/IconHero'
import { AccessorySelectorSectionShowcase } from '@/screens/showcase/accessories/AccessorySelectorSectionShowcase'
import {
  AccessoryCapabilityRowShowcase,
  AccessoryCompatibilityNoticeShowcase,
  GroundClearanceReadoutShowcase,
} from '@/screens/showcase/accessories/AccessoryManifestShowcase'
import { BrakeLightStatesShowcase } from '@/screens/showcase/accessories/BrakeLightStatesShowcase'
import { SensorReadoutShowcase } from '@/screens/showcase/accessories/SensorReadoutShowcase'
import { SHOWCASE_ICONS } from '@/screens/showcase/showcaseIcons'

export default function AccessoryComponentsPage() {
  return (
    <Page>
      <IconHero
        icons={SHOWCASE_ICONS.accessories}
        description="Accessories: the selector's section, compatibility verdicts, capability rows, the brake-light state strip, and the live ground-clearance readout."
      />
      <AccessorySelectorSectionShowcase />
      <AccessoryCompatibilityNoticeShowcase />
      <AccessoryCapabilityRowShowcase />
      <BrakeLightStatesShowcase />
      <GroundClearanceReadoutShowcase />
      <SensorReadoutShowcase />
    </Page>
  )
}
