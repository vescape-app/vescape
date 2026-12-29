import { ScrollView, StyleSheet } from 'react-native'
import { CheckIcon } from 'phosphor-react-native'

import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { useAccent } from '@/components/controls/accent'
import { useColoredControlSurface } from '@/components/controls/coloredControlSurface'
import type { SelectOption } from '@/components/forms/Select'
import { createThemedStyles } from '@/hooks/createThemedStyles'

interface DropdownOptionListProps<T extends string> {
  options: SelectOption<T>[]
  value: T
  onSelect: (value: T) => void
  testID?: string
}

export function DropdownOptionList<T extends string>({
  options,
  value,
  onSelect,
  testID,
}: DropdownOptionListProps<T>) {
  const styles = useStyles()
  const surface = useColoredControlSurface(useAccent())

  return (
    <ScrollView bounces={false} showsVerticalScrollIndicator={false}>
      {options.map((option, index) => {
        const selected = option.value === value
        return (
          <Touchable
            key={option.value}
            {...(testID ? { testID: `${testID}-option-${option.value}` } : {})}
            feedback="row"
            style={[
              styles.option,
              index < options.length - 1 && styles.optionBorder,
              selected && { backgroundColor: surface.selected },
            ]}
            onPress={() => onSelect(option.value)}
            accessibilityRole="menuitem"
            selected={selected}
          >
            <Text
              variant="body"
              style={[styles.optionText, selected && { color: surface.tint, fontWeight: '600' }]}
            >
              {option.label}
            </Text>
            {selected ? <CheckIcon size={14} color={surface.tint} weight="bold" /> : null}
          </Touchable>
        )
      })}
    </ScrollView>
  )
}

const useStyles = createThemedStyles((t) => ({
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  optionBorder: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.control.divider,
  },
  optionText: { color: t.control.text },
}))
