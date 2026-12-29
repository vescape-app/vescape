import { PageScrollView } from '@/components/base/PageScrollView'
import { StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { ToolboxIcon, VibrateIcon, WarningIcon } from 'phosphor-react-native'

import { IconHero } from '@/components/settings/IconHero'
import { theme } from '@/constants/theme'
import { BoardWarningProbe } from '@/screens/showcase/other/BoardWarningProbe'
import { BreakersProbe } from '@/screens/showcase/other/BreakersProbe'
import { HapticsProbe } from '@/screens/showcase/other/HapticsProbe'
import { RideNoticeProbe } from '@/screens/showcase/other/RideNoticeProbe'
import type { TrioIcons } from '@/components/base/IconTrio'

const OTHER_ICONS: TrioIcons = [
  { icon: WarningIcon, accent: 'orange' },
  { icon: ToolboxIcon, accent: 'amber' },
  { icon: VibrateIcon, accent: 'purple' },
]

export default function OtherSettingsScreen() {
  return (
    <SafeAreaView style={styles.container} edges={[]}>
      <PageScrollView contentContainerStyle={styles.content}>
        <IconHero icons={OTHER_ICONS} description="Small platform probes and local experiments." />
        <BoardWarningProbe />
        <RideNoticeProbe />
        <BreakersProbe />
        <HapticsProbe />
      </PageScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.neutral.bg,
  },
  content: {
    padding: 16,
    gap: 8,
  },
})
