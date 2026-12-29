import { View } from 'react-native'
import type { BrakeLightMode } from 'vescape-core'

import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { theme, type AlphaLevel } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'

interface LightState {
  mode: BrakeLightMode
  label: string
  appearance: string
  beam: Beam
}

interface Beam {
  dashes: number
  thickness: number
  alpha: AlphaLevel
  dark?: boolean
}

function lightStates(parked: 'off' | 'glow'): LightState[] {
  return [
    {
      mode: 'not_riding',
      label: 'Parked',
      appearance: parked === 'glow' ? 'Red glow' : 'Off',
      beam:
        parked === 'glow'
          ? { dashes: 1, thickness: 2, alpha: 0.3 }
          : { dashes: 1, thickness: 2, alpha: 0.4, dark: true },
    },
    {
      mode: 'riding',
      label: 'Riding',
      appearance: 'Dim red',
      beam: { dashes: 1, thickness: 2, alpha: 0.6 },
    },
    {
      mode: 'braking',
      label: 'Braking',
      appearance: 'Bright red',
      beam: { dashes: 1, thickness: 3, alpha: 1 },
    },
    {
      mode: 'hard_braking',
      label: 'Hard braking',
      appearance: 'Blinking',
      beam: { dashes: 4, thickness: 3, alpha: 1 },
    },
  ]
}

export interface BrakeLightStatesProps {
  activeMode: BrakeLightMode | null
  previewMode: BrakeLightMode | null
  parked: 'off' | 'glow'
  previewSecondsLeft?: number | null
  disabled?: boolean
  onPreview: (mode: BrakeLightMode | null) => void
}

export function BrakeLightStates({
  activeMode,
  previewMode,
  parked,
  previewSecondsLeft,
  disabled,
  onPreview,
}: BrakeLightStatesProps) {
  const styles = useStyles()
  return (
    <View style={styles.grid}>
      {lightStates(parked).map((state) => {
        const live = state.mode === activeMode
        const held = state.mode === previewMode
        return (
          <Touchable
            key={state.mode}
            style={[
              styles.tile,
              live && styles.tileLive,
              held && styles.tileHeld,
              disabled && styles.tileDisabled,
            ]}
            disabled={disabled}
            onPress={() => onPreview(held ? null : state.mode)}
            selected={live}
            accessibilityLabel={`${state.label}, ${state.appearance}${live ? ', showing now' : ''}`}
            testID={`brake-light-state-${state.mode}`}
          >
            <BeamStrip beam={state.beam} />
            <Text variant="detail" weight="700" numberOfLines={1}>
              {state.label}
            </Text>
            <Text variant="caption" tone="secondary" numberOfLines={1}>
              {state.appearance}
            </Text>
            {held ? (
              <Text variant="micro" tone="red" weight="700" style={styles.tag}>
                {previewSecondsLeft == null ? 'HELD' : `HELD ${previewSecondsLeft}s`}
              </Text>
            ) : live ? (
              <Text variant="micro" tone="secondary" weight="700" style={styles.tag}>
                NOW
              </Text>
            ) : (
              <Text variant="micro" tone="dim">
                Tap to test
              </Text>
            )}
          </Touchable>
        )
      })}
    </View>
  )
}

function BeamStrip({ beam }: { beam: Beam }) {
  const styles = useStyles()
  const color = beam.dark
    ? theme.alpha(theme.neutral.textDim, beam.alpha)
    : theme.alpha(theme.palette.red.light, beam.alpha)

  return (
    <View style={styles.beam}>
      {Array.from({ length: beam.dashes }, (_, index) => (
        <View
          key={index}
          style={{
            flex: 1,
            height: beam.thickness,
            borderRadius: beam.thickness / 2,
            backgroundColor: color,
          }}
        />
      ))}
    </View>
  )
}

const useStyles = createThemedStyles((t) => ({
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.space.sm,
  },
  tile: {
    flexGrow: 1,
    flexBasis: '46%',
    alignItems: 'center',
    gap: theme.space.xs,
    paddingVertical: 14,
    paddingHorizontal: 10,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: t.neutral.border,
    backgroundColor: t.neutral.surface,
  },
  tileLive: {
    borderColor: t.alpha(t.palette.red.color, 0.6),
    backgroundColor: t.alpha(t.palette.red.color, 0.1),
  },
  tileHeld: { borderColor: t.palette.red.color },
  tileDisabled: { opacity: 0.45 },
  beam: {
    width: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.xs,
    height: 10,
    marginBottom: theme.space.xs,
  },
  tag: { letterSpacing: 0.4 },
}))
