import { Pressable, StyleSheet } from 'react-native'
import { ArrowCounterClockwiseIcon } from 'phosphor-react-native'

import { Text } from '@/components/base/Text'
import { theme } from '@/constants/theme'
import { useResolvedColor } from '@/hooks/useTheme'

export function ResetLink({
  label,
  onPress,
  testID,
}: {
  label: string
  onPress: () => void
  testID?: string
}) {
  const color = useResolvedColor(theme.palette.sky.color)
  return (
    <Pressable
      onPress={onPress}
      hitSlop={8}
      accessibilityRole="button"
      style={({ pressed }) => [styles.reset, pressed && styles.pressed]}
      testID={testID}
    >
      <ArrowCounterClockwiseIcon size={15} color={color} weight="bold" />
      <Text style={[styles.label, { color }]}>{label}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  reset: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 28,
  },
  label: { fontSize: 13, fontWeight: '700' },
  pressed: { opacity: 0.6 },
})
