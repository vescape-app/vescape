import { PageScrollView } from '@/components/base/PageScrollView'
import { StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { router } from 'expo-router'
import {
  CameraRotateIcon,
  CodeIcon,
  PathIcon,
  RecordIcon,
  SpeakerHighIcon,
  SwatchesIcon,
  ToolboxIcon,
} from 'phosphor-react-native'

import { routes } from '@/navigation/routes'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { SettingsRow } from '@/components/settings/SettingsRow'
import { IconHero } from '@/components/settings/IconHero'
import { theme } from '@/constants/theme'
import { VirtualHubCard } from '@/modules/diagnostics/components/VirtualHubCard'
import type { TrioIcons } from '@/components/base/IconTrio'

const DEV_ICONS: TrioIcons = [
  { icon: SwatchesIcon, accent: 'purple' },
  { icon: CodeIcon, accent: 'yellow' },
  { icon: RecordIcon, accent: 'orange' },
]

// @parity /src/modules/diagnostics/components/DevBadge.tsx `DEV_PAGE_SHORTCUTS`
const DEV_PAGE_SHORTCUTS = [
  {
    label: 'Components library',
    hint: 'Browse all UI components with live props',
    route: routes.settingsComponents,
    icon: SwatchesIcon,
    iconColor: theme.palette.purple.color,
  },
  {
    label: 'Debug recordings',
    hint: 'Capture and export raw BLE sessions',
    route: routes.settingsDebugRecordings,
    icon: RecordIcon,
    iconColor: theme.status.warning.color,
  },
  {
    label: 'Camera playground',
    hint: 'Tune the spring camera engine against fake GPS',
    route: routes.devMapPlayground,
    icon: CameraRotateIcon,
    iconColor: theme.palette.violet.color,
  },
  {
    label: 'Rail generator prototype',
    hint: 'Build and copy rail profile point presets',
    route: routes.devRailGeneratorPrototype,
    icon: PathIcon,
    iconColor: theme.palette.cyan.color,
  },
  {
    label: 'Alert sounds',
    hint: 'Play severity sounds, Geiger, voice lines and TTS',
    route: routes.settingsAlertSounds,
    icon: SpeakerHighIcon,
    iconColor: theme.settingsIcon.sounds,
  },
  {
    label: 'Other',
    hint: 'Small platform probes and local experiments',
    route: routes.settingsOther,
    icon: ToolboxIcon,
    iconColor: theme.palette.amber.color,
  },
]

export default function DevSettingsScreen() {
  return (
    <SafeAreaView style={styles.container} edges={[]}>
      <PageScrollView contentContainerStyle={styles.content}>
        <IconHero
          icons={DEV_ICONS}
          description="Diagnostics, local verification, and component previews."
        />
        <SettingsCard>
          {DEV_PAGE_SHORTCUTS.map((page) => (
            <SettingsRow
              key={page.label}
              icon={page.icon}
              iconColor={page.iconColor}
              label={page.label}
              hint={page.hint}
              onPress={() => router.push(page.route)}
            />
          ))}
        </SettingsCard>
        <VirtualHubCard />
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
