import { useCallback, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { SpeakerHighIcon } from 'phosphor-react-native'
import { previewAlertSound } from 'vescape-core'

import { Button } from '@/components/base/Button'
import { Card } from '@/components/base/Card'
import { Text } from '@/components/base/Text'
import { Input } from '@/components/forms/Input'
import { SettingsSectionTitle } from '@/components/settings/SettingsSectionTitle'
import { theme } from '@/constants/theme'
import { ProbeChip, probeStyles } from '@/screens/showcase/sounds/ProbeChip'

const TTS_EXAMPLES = [
  'Battery {voltage} volts, {percent}%',
  '{value} {unit}',
  'Warning! {value} {unit}',
]

export function TtsProbe() {
  const [ttsTemplate, setTtsTemplate] = useState('Battery {voltage} volts, {percent}%')

  const handleSpeakTts = useCallback(() => {
    previewAlertSound(`tts:${ttsTemplate}`)
  }, [ttsTemplate])

  return (
    <>
      <SettingsSectionTitle>Message Alert (TTS)</SettingsSectionTitle>
      <Card raised style={probeStyles.card}>
        <Text variant="caption" tone="dim">
          Placeholders: {'{value}'} {'{threshold}'} {'{unit}'}. Battery only: {'{voltage}'}{' '}
          {'{percent}'}
        </Text>
        <View style={probeStyles.chips}>
          {TTS_EXAMPLES.map((ex) => (
            <ProbeChip
              key={ex}
              label={ex}
              active={ttsTemplate === ex}
              onPress={() => setTtsTemplate(ex)}
            />
          ))}
        </View>
        <Input
          style={styles.input}
          value={ttsTemplate}
          onChangeText={setTtsTemplate}
          placeholder="Enter template…"
          autoCapitalize="none"
          autoCorrect={false}
        />
        <Button
          label="Speak"
          icon={SpeakerHighIcon}
          size="lg"
          accent={theme.palette.sky.color}
          onPress={handleSpeakTts}
        />
      </Card>
    </>
  )
}

const styles = StyleSheet.create({
  input: {
    fontSize: 13,
    fontFamily: 'monospace',
  },
})
