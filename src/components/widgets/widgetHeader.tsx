import { StyleSheet, View } from 'react-native'
import type { Icon } from 'phosphor-react-native'

import { Text } from '@/components/base/Text'
import { theme, type ThemeColor } from '@/constants/theme'

export interface WidgetHeaderProps {
  icon: Icon
  title: string
  description?: string
  accent?: ThemeColor
}

export function WidgetHeader({
  icon: IconComponent,
  title,
  description,
  accent = theme.neutral.textSecondary,
  size = 'md',
}: WidgetHeaderProps & { size?: 'md' | 'lg' }) {
  return (
    <View style={styles.titleRow}>
      <IconComponent size={size === 'lg' ? 24 : 22} color={accent} weight="duotone" />
      <View style={styles.textColumn}>
        <Text style={[styles.title, size === 'lg' && styles.titleLarge]} numberOfLines={1}>
          {title}
        </Text>
        {description ? (
          <Text style={styles.description} numberOfLines={2}>
            {description}
          </Text>
        ) : null}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  titleRow: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  textColumn: {
    flex: 1,
    minWidth: 0,
    gap: 6,
  },
  title: {
    color: theme.neutral.textPrimary,
    fontSize: 15,
    fontWeight: '800',
  },
  titleLarge: {
    fontSize: 18,
  },
  description: {
    color: theme.neutral.textSecondary,
    fontSize: 12,
    lineHeight: 16,
  },
})
