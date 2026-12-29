import { Page } from '@/components/base/Page'
import { ChatTextIcon, CloudRainIcon, SpeakerHighIcon } from 'phosphor-react-native'

import { IconHero } from '@/components/settings/IconHero'
import { AlertSoundProbe } from '@/screens/showcase/sounds/AlertSoundProbe'
import { TtsProbe } from '@/screens/showcase/sounds/TtsProbe'
import { VoiceProbe, WeatherProbe } from '@/screens/showcase/sounds/VoiceProbe'
import type { TrioIcons } from '@/components/base/IconTrio'

const ALERT_SOUNDS_ICONS: TrioIcons = [
  { icon: ChatTextIcon, accent: 'teal' },
  { icon: SpeakerHighIcon, accent: 'pink' },
  { icon: CloudRainIcon, accent: 'blue' },
]

export function AlertSoundsDevScreen() {
  return (
    <Page padding="lg" gap="sm">
      <IconHero
        icons={ALERT_SOUNDS_ICONS}
        description="Severity sounds, Geiger, voice lines and TTS, played without a board."
      />
      <VoiceProbe />
      <WeatherProbe />
      <AlertSoundProbe />
      <TtsProbe />
    </Page>
  )
}
