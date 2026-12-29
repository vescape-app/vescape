import { StyleSheet, View } from 'react-native'

import { IconTile } from '@/components/base/IconTile'
import { ListRow } from '@/components/base/ListRow'
import { Text } from '@/components/base/Text'
import { AccessoryIcon } from '@/modules/accessories/constants/accessoryIcon'
import { accessoryStatusCopy } from '@/modules/accessories/lib/accessoryStatus'
import type { AccessoryLinkPhase } from 'vescape-core'
import { theme } from '@/constants/theme'
import { useResolvedNeutralColors } from '@/hooks/useTheme'

const TONE = {
  success: theme.status.success.color,
  neutral: theme.neutral.textDim,
  caution: theme.status.caution.color,
} as const

export interface AccessoryRowProps {
  name: string
  detail?: string | undefined
  phase: AccessoryLinkPhase
  needsSetup?: boolean
  onPress: () => void
}

export function AccessoryRow({ name, detail, phase, needsSetup, onPress }: AccessoryRowProps) {
  const neutral = useResolvedNeutralColors()
  const copy = accessoryStatusCopy(phase)
  const label = needsSetup ? 'Setup required' : copy.label
  const tone = needsSetup ? TONE.caution : TONE[copy.tone]
  const warn = needsSetup || phase === 'incompatible'
  const live = phase === 'connected' && !warn

  return (
    <ListRow
      density="compact"
      leading={
        <IconTile
          icon={AccessoryIcon}
          color={live || warn ? tone : neutral.textMuted}
          weight="regular"
          outline={live || warn ? theme.alpha(tone, 0.3) : theme.alpha(neutral.border, 0.6)}
        />
      }
      label={name}
      truncate
      meta={
        <View style={styles.metaLine}>
          <View
            style={[
              styles.dot,
              { borderColor: tone, backgroundColor: live ? tone : 'transparent' },
            ]}
          />
          <Text variant="caption" style={{ color: tone }}>
            {label}
          </Text>
          {detail ? (
            <Text variant="caption" tone="dim" style={styles.detail} numberOfLines={1}>
              · {detail}
            </Text>
          ) : null}
        </View>
      }
      chevron={false}
      onPress={onPress}
      accessibilityLabel={`${name}, ${label}`}
      testID={`accessory-row-${name}`}
    />
  )
}

const styles = StyleSheet.create({
  metaLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.xs,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: theme.radius.pill,
    borderWidth: 1.5,
  },
  detail: { flexShrink: 1 },
})
