import { useState } from 'react'
import { TextInput, View } from 'react-native'

import { Button } from '@/components/base/Button'
import { Card } from '@/components/base/Card'
import { Text } from '@/components/base/Text'
import { SettingsSectionTitle } from '@/components/settings/SettingsSectionTitle'
import { theme } from '@/constants/theme'
import { textVariants } from '@/constants/typography'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import { useResolvedNeutralColors } from '@/hooks/useTheme'
import { BREAKER_KEYS, type BreakerKey } from '@/modules/release/constants/breakers'
import {
  setDevBreakerOverride,
  useBreaker,
  useBreakersStore,
} from '@/modules/release/store/breakersStore'

function RegisteredBreakerRow({ breakerKey }: { breakerKey: BreakerKey }) {
  const enabled = useBreaker(breakerKey)
  const remoteOn = useBreakersStore((s) => s.remote.includes(breakerKey))
  const override = useBreakersStore((s) => s.overrides[breakerKey])

  return (
    <BreakerRow breakerKey={breakerKey} enabled={enabled} remoteOn={remoteOn} override={override} />
  )
}

function BreakerRow({
  breakerKey,
  enabled,
  remoteOn,
  override,
}: {
  breakerKey: string
  enabled: boolean
  remoteOn: boolean
  override: boolean | undefined
}) {
  const styles = useStyles()
  return (
    <View style={styles.itemRow}>
      <View style={styles.itemText}>
        <Text variant="detail" weight="700">
          {breakerKey}
        </Text>
        <Text variant="caption" tone="secondary">
          effective: {enabled ? 'on' : 'off'} · remote: {remoteOn ? 'on' : 'off'}
          {override === undefined ? '' : ` · override: ${override ? 'on' : 'off'}`}
        </Text>
      </View>
      <View style={styles.actions}>
        {__DEV__ && (
          <>
            <Button
              label="On"
              size="sm"
              variant="secondary"
              onPress={() => setDevBreakerOverride(breakerKey, true)}
            />
            <Button
              label="Off"
              size="sm"
              variant="secondary"
              onPress={() => setDevBreakerOverride(breakerKey, false)}
            />
            {override !== undefined && (
              <Button
                label="Reset"
                size="sm"
                variant="destructive"
                onPress={() => setDevBreakerOverride(breakerKey, null)}
              />
            )}
          </>
        )}
      </View>
    </View>
  )
}

export function BreakersProbe() {
  const styles = useStyles()
  const neutral = useResolvedNeutralColors()
  const breakers = useBreakersStore((s) => s.breakers)
  const remote = useBreakersStore((s) => s.remote)
  const overrides = useBreakersStore((s) => s.overrides)
  const [customKey, setCustomKey] = useState('')

  const registered = new Set<string>(BREAKER_KEYS)
  const extraKeys = Array.from(new Set([...remote, ...Object.keys(overrides)]))
    .filter((key) => !registered.has(key))
    .sort()

  const applyCustom = (enabled: boolean) => {
    const trimmed = customKey.trim()
    if (!trimmed) return
    setDevBreakerOverride(trimmed, enabled)
    setCustomKey('')
  }

  return (
    <>
      <SettingsSectionTitle>Breakers</SettingsSectionTitle>
      <Card raised padding="md" style={styles.card}>
        <Text variant="caption" tone="dim">
          {__DEV__
            ? 'Debug-only local overrides for server Breakers. Overrides stay in memory and never alter persisted remote state.'
            : 'Read-only view of server Breakers. Local overrides are disabled in release builds.'}
        </Text>
        {BREAKER_KEYS.map((key) => (
          <RegisteredBreakerRow key={key} breakerKey={key} />
        ))}
        {extraKeys.map((key) => (
          <BreakerRow
            key={key}
            breakerKey={key}
            enabled={breakers.includes(key)}
            remoteOn={remote.includes(key)}
            override={overrides[key]}
          />
        ))}
        {BREAKER_KEYS.length === 0 && extraKeys.length === 0 && (
          <Text variant="hint" tone="muted">
            No active or overridden Breakers.
          </Text>
        )}
        {__DEV__ && (
          <View style={styles.inputRow}>
            <TextInput
              value={customKey}
              onChangeText={setCustomKey}
              placeholder="Override key (e.g. crew-map)"
              placeholderTextColor={neutral.textDim}
              autoCapitalize="none"
              autoCorrect={false}
              style={styles.input}
            />
            <Button label="On" size="sm" variant="secondary" onPress={() => applyCustom(true)} />
            <Button label="Off" size="sm" variant="secondary" onPress={() => applyCustom(false)} />
          </View>
        )}
      </Card>
    </>
  )
}

const useStyles = createThemedStyles((t) => ({
  card: {
    gap: 10,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.space.sm,
  },
  itemText: {
    flex: 1,
  },
  actions: {
    flexDirection: 'row',
    gap: 6,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  input: {
    flex: 1,
    backgroundColor: t.neutral.surfaceDeep,
    borderWidth: 1,
    borderColor: t.neutral.border,
    borderRadius: theme.radius.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
    color: t.neutral.textPrimary,
    ...textVariants.hint,
  },
}))
