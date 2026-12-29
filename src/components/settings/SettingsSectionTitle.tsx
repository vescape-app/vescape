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
  return (
    <View style={styles.row}>
      {IconComp ? (
        <IconComp size={theme.iconSize.sm} color={neutral.textMuted} weight="duotone" />
      ) : null}
      <Text variant="section" style={styles.title}>
        {children}
      </Text>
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
  title: { flexShrink: 1 },
})
