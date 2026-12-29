import { StyleSheet, View } from 'react-native'
import type { AccessoryCapability, AccessoryLinkPhase } from 'vescape-core'

import { IconTile } from '@/components/base/IconTile'
import { ListRow } from '@/components/base/ListRow'
import { Text } from '@/components/base/Text'
import { capabilityPresentation } from '@/modules/accessories/constants/accessoryCapabilities'
import { capabilityStateCopy } from '@/modules/accessories/lib/capabilityStateCopy'
import { theme } from '@/constants/theme'
import { useResolvedNeutralColors } from '@/hooks/useTheme'

export function AccessoryCapabilityRow({
  capability,
  phase,
  onPress,
}: {
  capability: AccessoryCapability
  phase?: AccessoryLinkPhase
  onPress?: () => void
}) {
  const neutral = useResolvedNeutralColors()
  const { title, description, icon: CapabilityIcon } = capabilityPresentation(capability)
  const off = capability.supported && capability.enabled === false
  const tint = !capability.supported
    ? theme.neutral.textDim
    : off
      ? theme.neutral.textMuted
      : theme.palette.sky.color
  const badge = !capability.supported
    ? { label: 'Unsupported', tint }
    : off
      ? { label: 'Off', tint: theme.status.caution.color }
      : null
  const state =
    phase === 'connected' && capability.supported && !off
      ? capabilityStateCopy(capability, phase)
      : null

  return (
    <ListRow
      leading={
        <IconTile icon={CapabilityIcon} color={tint} outline={theme.alpha(neutral.border, 0.6)} />
      }
      label={title}
      badge={
        badge ? (
          <View style={[styles.badge, { borderColor: badge.tint }]}>
            <Text variant="micro" weight="700" style={[styles.badgeText, { color: badge.tint }]}>
              {badge.label}
            </Text>
          </View>
        ) : null
      }
      hint={description}
      meta={
        state ? (
          <Text variant="caption" tone="sky" weight="600">
            {state}
          </Text>
        ) : null
      }
      {...(onPress
        ? {
            onPress,
            accessibilityLabel: `Configure ${title}`,
            testID: `accessory-capability-${capability.id}`,
          }
        : {})}
    />
  )
}

const styles = StyleSheet.create({
  badge: {
    borderWidth: 1,
    borderRadius: theme.radius.xs,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  badgeText: {
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
})
