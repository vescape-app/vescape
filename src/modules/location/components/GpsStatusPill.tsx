import { GpsFixIcon, GpsSlashIcon } from 'phosphor-react-native'
import { View, type StyleProp, type ViewStyle } from 'react-native'

import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { theme } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import type { GpsStatusBadge } from '@/modules/location/lib/gpsStatusBadge'

export function GpsStatusPill({
  badge,
  style,
  onPress,
}: {
  badge: GpsStatusBadge
  style?: StyleProp<ViewStyle>
  onPress?: () => void
}) {
  const styles = useStyles()
  const Icon = badge.kind === 'off' || badge.kind === 'blocked' ? GpsSlashIcon : GpsFixIcon
  const content = (
    <>
      <Icon size={13} color={theme.neutral.textMuted} weight="bold" />
      <Text variant="caption" tone="secondary" weight="600" numberOfLines={1}>
        {badge.label}
      </Text>
    </>
  )

  if (!onPress) {
    return (
      <View pointerEvents="none" style={[styles.row, style]}>
        <View style={styles.pill}>{content}</View>
      </View>
    )
  }

  return (
    <View pointerEvents="box-none" style={[styles.row, style]}>
      <Touchable accessibilityLabel={badge.label} hitSlop={8} onPress={onPress} style={styles.pill}>
        {content}
      </Touchable>
    </View>
  )
}

const useStyles = createThemedStyles((t) => ({
  row: {
    alignItems: 'center',
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: t.neutral.border,
    backgroundColor: t.alpha(t.neutral.bg, 0.85),
  },
}))
