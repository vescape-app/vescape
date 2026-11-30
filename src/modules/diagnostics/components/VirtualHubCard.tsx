import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { getVirtualHubSettings, setVirtualHubOverrideUrl } from 'vescape-core'

import { Button } from '@/components/base/Button'
import { Text } from '@/components/base/Text'
import { Input } from '@/components/forms/Input'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { SettingsSectionTitle } from '@/components/settings/SettingsSectionTitle'
import { theme } from '@/constants/theme'
import { isHubUrl, normalizeHubUrl } from '@/modules/diagnostics/lib/virtualHub'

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
    const url = normalizeHubUrl(draft)
    if (url && !isHubUrl(url)) {
      setError('Enter an http:// or https:// address')
      return
    }
    setError(null)
    const next = setVirtualHubOverrideUrl(url)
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
      <SettingsCard>
        <View style={styles.body}>
          <Text style={styles.url} numberOfLines={1}>
            {settings.url ?? 'No Hub address'}
          </Text>
          <Text style={styles.hint}>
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
          {error ? <Text style={styles.error}>{error}</Text> : null}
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
        </View>
      </SettingsCard>
    </>
  )
}

const styles = StyleSheet.create({
  body: {
    padding: 14,
    gap: 10,
  },
  url: {
    color: theme.neutral.textPrimary,
    fontSize: 14,
    fontWeight: '700',
  },
  hint: {
    color: theme.neutral.textDim,
    fontSize: 12,
    lineHeight: 16,
  },
  error: {
    color: theme.status.error.text,
    fontSize: 12,
  },
  row: {
    flexDirection: 'row',
    gap: 8,
  },
  button: {
    flex: 1,
  },
})
