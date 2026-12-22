import { PageScrollView } from '@/components/base/PageScrollView'
import { StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { ChatTextIcon, CloudRainIcon, SpeakerHighIcon } from 'phosphor-react-native'

import { IconHero } from '@/components/settings/IconHero'
import { theme } from '@/constants/theme'
import { AlertSoundProbe } from '@/screens/showcase/sounds/AlertSoundProbe'
import { TtsProbe } from '@/screens/showcase/sounds/TtsProbe'
import { VoiceProbe, WeatherProbe } from '@/screens/showcase/sounds/VoiceProbe'
import type { TrioIcons } from '@/components/base/IconTrio'

const ALERT_SOUNDS_ICONS: TrioIcons = [
  { icon: ChatTextIcon, accent: 'teal' },
  { icon: SpeakerHighIcon, accent: 'pink' },
  { icon: CloudRainIcon, accent: 'blue' },
]

export default function AlertSoundsDevScreen() {
  return (
    <SafeAreaView style={styles.container} edges={[]}>
      <PageScrollView contentContainerStyle={styles.content}>
        <IconHero
          icons={ALERT_SOUNDS_ICONS}
          description="Severity sounds, Geiger, voice lines and TTS, played without a board."
        />
        <VoiceProbe />
        <WeatherProbe />
        <AlertSoundProbe />
        <TtsProbe />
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
