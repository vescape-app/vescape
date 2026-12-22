import type { TrioIcons } from '@/components/base/IconTrio'
import { PageScrollView } from '@/components/base/PageScrollView'
import { StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import {
  ArrowUpRightIcon,
  CrownIcon,
  PaletteIcon,
  ShieldCheckIcon,
  UsersIcon,
} from 'phosphor-react-native'

import { IconHero } from '@/components/settings/IconHero'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { SettingsRow } from '@/components/settings/SettingsRow'
import { SettingsSectionTitle } from '@/components/settings/SettingsSectionTitle'
import { theme } from '@/constants/theme'
import { openExternalUrl } from '@/components/base/openExternalUrl'
import { useResolvedNeutralColors } from '@/hooks/useTheme'
import { DiscordPill } from '@/modules/settings/components/DiscordPill'

const PRIVACY_POLICY_URL = 'https://vescape.app/privacy'

const ABOUT_ICONS: TrioIcons = [
  { icon: CrownIcon, accent: 'sky' },
  { icon: UsersIcon, accent: 'cyan' },
  { icon: PaletteIcon, accent: 'yellow' },
]

export default function AboutScreen() {
  const neutral = useResolvedNeutralColors()

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: neutral.bg }]} edges={[]}>
      <PageScrollView contentContainerStyle={styles.content}>
        <IconHero
          icons={ABOUT_ICONS}
          title="About us"
          description="The people who built this app, with a little less seriousness."
        >
          <DiscordPill />
        </IconHero>
        <SettingsSectionTitle>Vescape team</SettingsSectionTitle>
        <SettingsCard>
          <SettingsRow
            icon={CrownIcon}
            iconColor={theme.palette.sky.color}
            label="Kacper Kozak"
            hint="Look mom, I'm a king."
          />
          <SettingsRow
            icon={PaletteIcon}
            iconColor={theme.palette.yellow.color}
            label="Bartosz Kozak"
            hint="One more feature, app will hold it."
          />
        </SettingsCard>
        <SettingsCard>
          <SettingsRow
            focusId="privacy-policy"
            icon={ShieldCheckIcon}
            iconColor={theme.palette.cyan.color}
            label="Privacy policy"
            hint="Data, Public Ride sharing, and contact"
            right={<ArrowUpRightIcon size={18} color={neutral.textMuted} weight="bold" />}
            onPress={() => openExternalUrl(PRIVACY_POLICY_URL, 'privacy_policy_link')}
          />
        </SettingsCard>
      </PageScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    padding: 16,
    gap: 8,
  },
})
