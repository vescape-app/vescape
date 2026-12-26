import type { Icon } from 'phosphor-react-native'
import { View } from 'react-native'

import { Text } from '@/components/base/Text'
import { theme, type ThemeColor } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'

interface ConfigBadgeProps {
  label: string
  icon?: Icon
  hue?: { text: ThemeColor; bg: ThemeColor; border: ThemeColor }
}

export function ConfigBadge({ label, icon: IconComponent, hue }: ConfigBadgeProps) {
  const styles = useStyles()
  return (
    <View style={[styles.badge, hue && { backgroundColor: hue.bg, borderColor: hue.border }]}>
      {IconComponent && hue ? <IconComponent size={12} color={hue.text} weight="duotone" /> : null}
      <Text variant="caption" weight="700" tone="muted" style={hue && { color: hue.text }}>
        {label}
      </Text>
    </View>
  )
}

const useStyles = createThemedStyles((t) => ({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderWidth: 1,
    borderRadius: theme.radius.sm,
    borderColor: t.neutral.border,
  },
}))
