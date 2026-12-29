import { StyleSheet } from 'react-native'

import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { theme } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'

export function ProbeChip({
  label,
  active,
  onPress,
}: {
  label: string
  active: boolean
  onPress: () => void
}) {
  const styles = useStyles()
  return (
    <Touchable selected={active} style={[styles.chip, active && styles.active]} onPress={onPress}>
      <Text variant="hint" tone={active ? 'primary' : 'muted'}>
        {label}
      </Text>
    </Touchable>
  )
}

export const probeStyles = StyleSheet.create({
  card: { padding: 14, gap: theme.space.md },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.sm },
})

const useStyles = createThemedStyles((t) => ({
  chip: {
    backgroundColor: t.neutral.surfaceDeep,
    borderWidth: 1,
    borderColor: t.neutral.border,
    borderRadius: theme.radius.sm,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  active: {
    borderColor: t.palette.sky.color,
    backgroundColor: t.palette.sky.bg,
  },
}))
