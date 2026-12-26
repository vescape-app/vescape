import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { getVirtualHubSettings, setVirtualHubOverrideUrl } from 'vescape-core'

import { Button } from '@/components/base/Button'
import { InlineError } from '@/components/base/InlineError'
import { Card } from '@/components/base/Card'
import { Text } from '@/components/base/Text'
import { Input } from '@/components/forms/Input'
import { SettingsSectionTitle } from '@/components/settings/SettingsSectionTitle'
import { theme } from '@/constants/theme'
import { parseHubUrl } from '@/modules/diagnostics/lib/virtualHub'

export function VirtualHubCard() {
  const [settings, setSettings] = useState(getVirtualHubSettings)
  const [draft, setDraft] = useState(settings.overrideUrl ?? '')
  const [error, setError] = useState<string | null>(null)

  if (!settings.available) return null

  const source = settings.overrideUrl
    ? 'Override'
    : settings.defaultUrl
      ? 'Metro host'
      : 'Not known yet'

  const save = () => {
    const input = parseHubUrl(draft)
    if ('error' in input) {
      setError(input.error)
      return
    }
    setError(null)
    const next = setVirtualHubOverrideUrl(input.url)
    setSettings(next)
    setDraft(next.overrideUrl ?? '')
  }

  const useDefault = () => {
    setError(null)
    setSettings(setVirtualHubOverrideUrl(null))
    setDraft('')
  }

  return (
    <>
      <SettingsSectionTitle>Virtual Hub</SettingsSectionTitle>
      <Card padding="md" style={styles.body}>
        <Text variant="body" weight="700" numberOfLines={1}>
          {settings.url ?? 'No Hub address'}
        </Text>
        <Text variant="note" tone="muted">
          {source}. Virtual Boards from this Hub appear in the board scan next to real boards.
        </Text>
        <Input
          value={draft}
          onChangeText={setDraft}
          placeholder={settings.defaultUrl ?? 'http://192.168.1.20:7878'}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          returnKeyType="done"
          onSubmitEditing={save}
        />
        <InlineError message={error} />
        <View style={styles.row}>
          <Button label="Save" size="sm" onPress={save} style={styles.button} />
          <Button
            label="Use Metro default"
            size="sm"
            variant="secondary"
            onPress={useDefault}
            disabled={!settings.overrideUrl}
            style={styles.button}
          />
        </View>
      </Card>
    </>
  )
}

const styles = StyleSheet.create({
  body: {
    gap: 10,
  },
  row: {
    flexDirection: 'row',
    gap: theme.space.sm,
  },
  button: {
    flex: 1,
  },
})
