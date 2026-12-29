import { Page } from '@/components/base/Page'
import { ToolboxIcon, VibrateIcon, WarningIcon } from 'phosphor-react-native'

import { IconHero } from '@/components/settings/IconHero'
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

export function OtherSettingsScreen() {
  return (
    <Page padding="lg" gap="sm">
      <IconHero icons={OTHER_ICONS} description="Small platform probes and local experiments." />
      <BoardWarningProbe />
      <RideNoticeProbe />
      <BreakersProbe />
      <HapticsProbe />
    </Page>
  )
}
