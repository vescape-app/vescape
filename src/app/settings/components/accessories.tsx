import { PageScrollView } from '@/components/base/PageScrollView'
import { StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { IconHero } from '@/components/settings/IconHero'
import { AccessorySelectorSectionShowcase } from '@/screens/showcase/accessories/AccessorySelectorSectionShowcase'
import {
  AccessoryCapabilityRowShowcase,
  AccessoryCompatibilityNoticeShowcase,
  GroundClearanceReadoutShowcase,
} from '@/screens/showcase/accessories/AccessoryManifestShowcase'
import { BrakeLightStatesShowcase } from '@/screens/showcase/accessories/BrakeLightStatesShowcase'
import { SensorReadoutShowcase } from '@/screens/showcase/accessories/SensorReadoutShowcase'
import { theme } from '@/constants/theme'
import { SHOWCASE_ICONS } from '@/screens/showcase/showcaseIcons'

export default function AccessoryComponentsPage() {
  return (
    <SafeAreaView style={styles.container} edges={[]}>
      <PageScrollView contentContainerStyle={styles.content}>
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
      </PageScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.neutral.bg },
  content: { padding: 12, gap: 12, paddingBottom: 40 },
})
