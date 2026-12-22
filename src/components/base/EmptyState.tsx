import { PlusIcon, type Icon } from 'phosphor-react-native'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/base/Button'
import { IconTrio, type TrioIcons } from '@/components/base/IconTrio'
import { Text } from '@/components/base/Text'
import { theme } from '@/constants/theme'
import { useResolvedNeutralColors } from '@/hooks/useTheme'

export interface EmptyStateAction {
  label: string
  onPress: () => void
  icon?: Icon
  testID?: string
}

interface EmptyStateProps {
  icons: TrioIcons
  title: string
  description: string
  action?: EmptyStateAction
}

export function EmptyState({ icons, title, description, action }: EmptyStateProps) {
  const neutral = useResolvedNeutralColors()

  return (
    <View style={styles.container}>
      <IconTrio icons={icons} />
      <View style={styles.text}>
        <Text style={[styles.title, { color: neutral.textPrimary }]}>{title}</Text>
        <Text style={[styles.description, { color: neutral.textMuted }]}>{description}</Text>
      </View>
      {action ? (
        <Button
          label={action.label}
          icon={action.icon ?? PlusIcon}
          size="lg"
          accent={theme.palette[icons[1].accent].color}
          onPress={action.onPress}
          testID={action.testID}
        />
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingBottom: 48,
    gap: 28,
  },
  text: {
    gap: 10,
  },
  title: {
    fontSize: 22,
    fontWeight: '700',
    lineHeight: 28,
    textAlign: 'center',
  },
  description: {
    fontSize: 14,
    fontWeight: '500',
    lineHeight: 20,
    textAlign: 'center',
  },
})
