import type { Icon } from 'phosphor-react-native'
import { StyleSheet, View } from 'react-native'

import { Text } from '@/components/base/Text'
import { theme } from '@/constants/theme'
import { useResolvedNeutralColors } from '@/hooks/useTheme'

export interface SettingsSectionTitleProps {
  children: string
  icon?: Icon
}

export function SettingsSectionTitle({ children, icon: IconComp }: SettingsSectionTitleProps) {
  const neutral = useResolvedNeutralColors()
  if (!IconComp) return <Text style={styles.title}>{children}</Text>
  return (
    <View style={styles.row}>
      <IconComp size={14} color={neutral.textMuted} weight="duotone" />
      <Text style={styles.rowTitle}>{children}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 8,
    marginBottom: 4,
    marginLeft: 4,
  },
  rowTitle: {
    color: theme.neutral.textMuted,
    fontSize: 13,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  title: {
    color: theme.neutral.textMuted,
    fontSize: 13,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginTop: 8,
    marginBottom: 4,
    marginLeft: 4,
  },
})
