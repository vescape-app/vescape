import { View } from 'react-native'
import { Switch } from '@/components/controls/Switch'
import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'

import { Button } from '@/components/base/Button'
import { createThemedStyles } from '@/hooks/createThemedStyles'

interface ToggleRowProps {
  label: string
  value: boolean
  onToggle: (v: boolean) => void
}

export function ToggleRow({ label, value, onToggle }: ToggleRowProps) {
  const styles = useStyles()
  return (
    <View style={styles.toggleRow}>
      <Text variant="caption" tone="secondary" weight="700" style={styles.label}>
        {label}
      </Text>
      <Switch value={value} onValueChange={onToggle} />
    </View>
  )
}

interface ChipRowProps {
  label: string
  options: string[]
  selected: string
  onSelect: (v: string) => void
}

export function ChipRow({ label, options, selected, onSelect }: ChipRowProps) {
  const styles = useStyles()
  return (
    <View style={styles.chipRow}>
      <Text variant="caption" tone="secondary" weight="700" style={styles.label}>
        {label}
      </Text>
      <View style={styles.chips}>
        {options.map((o) => (
          <Touchable
            key={o}
            selected={o === selected}
            style={[styles.chip, o === selected && styles.chipActive]}
            onPress={() => onSelect(o)}
          >
            <Text
              variant="micro"
              tone={o === selected ? 'primary' : 'muted'}
              weight="700"
              style={styles.label}
            >
              {o}
            </Text>
          </Touchable>
        ))}
      </View>
    </View>
  )
}

interface ValueRowProps {
  label: string
  value: string | number
}

export function ValueRow({ label, value }: ValueRowProps) {
  const styles = useStyles()
  return (
    <View style={styles.toggleRow}>
      <Text variant="caption" tone="secondary" weight="700" style={styles.label}>
        {label}
      </Text>
      <Text variant="detail" weight="700" style={styles.label}>
        {value}
      </Text>
    </View>
  )
}

interface OpenButtonProps {
  label?: string
  onPress: () => void
}

export function OpenButton({ label = 'Open Modal', onPress }: OpenButtonProps) {
  return <Button label={label} onPress={onPress} size="sm" />
}

const useStyles = createThemedStyles((t) => ({
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 28,
  },
  label: { fontFamily: 'monospace' },
  chipRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    minHeight: 28,
    gap: 8,
  },
  chips: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: 4,
  },
  chip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: t.neutral.surfaceDeep,
    borderWidth: 1,
    borderColor: t.neutral.border,
  },
  chipActive: {
    backgroundColor: t.palette.sky.border,
    borderColor: t.palette.sky.color,
  },
}))
