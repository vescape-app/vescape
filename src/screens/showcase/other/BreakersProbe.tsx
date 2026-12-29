import { useState } from 'react'
import { Pressable, StyleSheet, TextInput, View } from 'react-native'

import { Text } from '@/components/base/Text'
import { theme } from '@/constants/theme'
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
  return (
    <View style={styles.itemRow}>
      <View style={styles.itemText}>
        <Text style={styles.keyText}>{breakerKey}</Text>
        <Text style={styles.metaText}>
          effective: {enabled ? 'on' : 'off'} · remote: {remoteOn ? 'on' : 'off'}
          {override === undefined ? '' : ` · override: ${override ? 'on' : 'off'}`}
        </Text>
      </View>
      <View style={styles.actions}>
        {__DEV__ && (
          <>
            <Pressable style={styles.chip} onPress={() => setDevBreakerOverride(breakerKey, true)}>
              <Text style={styles.chipText}>On</Text>
            </Pressable>
            <Pressable style={styles.chip} onPress={() => setDevBreakerOverride(breakerKey, false)}>
              <Text style={styles.chipText}>Off</Text>
            </Pressable>
            {override !== undefined && (
              <Pressable
                style={styles.chip}
                onPress={() => setDevBreakerOverride(breakerKey, null)}
              >
                <Text style={styles.clearText}>Reset</Text>
              </Pressable>
            )}
          </>
        )}
      </View>
    </View>
  )
}

export function BreakersProbe() {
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
      <Text style={styles.sectionTitle}>Breakers</Text>
      <View style={styles.card}>
        <Text style={styles.hint}>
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
          <Text style={styles.emptyText}>No active or overridden Breakers.</Text>
        )}
        {__DEV__ && (
          <View style={styles.inputRow}>
            <TextInput
              value={customKey}
              onChangeText={setCustomKey}
              placeholder="Override key (e.g. crew-map)"
              placeholderTextColor={theme.neutral.textDim}
              autoCapitalize="none"
              autoCorrect={false}
              style={styles.input}
            />
            <Pressable style={styles.chip} onPress={() => applyCustom(true)}>
              <Text style={styles.chipText}>On</Text>
            </Pressable>
            <Pressable style={styles.chip} onPress={() => applyCustom(false)}>
              <Text style={styles.chipText}>Off</Text>
            </Pressable>
          </View>
        )}
      </View>
    </>
  )
}

const styles = StyleSheet.create({
  sectionTitle: {
    color: theme.neutral.textMuted,
    fontSize: 13,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginTop: 8,
    marginBottom: 4,
    marginLeft: 4,
  },
  card: {
    backgroundColor: theme.neutral.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.neutral.border,
    padding: 14,
    gap: 10,
  },
  hint: {
    color: theme.neutral.textDim,
    fontSize: 11,
    lineHeight: 16,
  },
  emptyText: {
    color: theme.neutral.textMuted,
    fontSize: 12,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  itemText: {
    flex: 1,
  },
  keyText: {
    color: theme.neutral.textPrimary,
    fontSize: 13,
    fontWeight: '700',
  },
  metaText: {
    color: theme.neutral.textSecondary,
    fontSize: 11,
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
    backgroundColor: theme.neutral.surfaceDeep,
    borderWidth: 1,
    borderColor: theme.neutral.border,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    color: theme.neutral.textPrimary,
    fontSize: 12,
  },
  chip: {
    backgroundColor: theme.neutral.surfaceDeep,
    borderWidth: 1,
    borderColor: theme.neutral.border,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  chipText: {
    color: theme.neutral.textPrimary,
    fontSize: 12,
    fontWeight: '700',
  },
  clearText: {
    color: theme.status.error.text,
    fontSize: 12,
    fontWeight: '700',
  },
})
