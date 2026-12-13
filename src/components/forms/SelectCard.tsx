import { useCallback, useRef, useState } from 'react'
import { Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native'
import { CaretDownIcon, type Icon as PhosphorIcon } from 'phosphor-react-native'

import { interaction, theme, type ThemeColor } from '@/constants/theme'
import { Dropdown } from '@/components/forms/Dropdown'
import { DropdownOptionList } from '@/components/forms/DropdownOptionList'
import type { SelectOption } from '@/components/forms/Select'
import { useResolvedSecondaryWidgetSurface } from '@/components/widgets/widgetSurface'

const MAX_DROPDOWN_HEIGHT = 280

interface SelectCardProps<T extends string = string> {
  icon: PhosphorIcon
  iconColor: ThemeColor
  title: string
  description?: string
  options: SelectOption<T>[]
  value: T
  onChange: (value: T) => void
  children?: React.ReactNode
  style?: ViewStyle
}

export function SelectCard<T extends string = string>({
  icon: Icon,
  iconColor,
  title,
  description,
  options,
  value,
  onChange,
  children,
  style,
}: SelectCardProps<T>) {
  const triggerRef = useRef<View>(null)
  const [open, setOpen] = useState(false)

  const selectedOption = options.find((o) => o.value === value)

  const surface = useResolvedSecondaryWidgetSurface()
  const handleSelect = useCallback(
    (optionValue: T) => {
      onChange(optionValue)
      setOpen(false)
    },
    [onChange],
  )

  return (
    <View style={[surface, styles.container, style]}>
      <Pressable
        ref={triggerRef}
        style={({ pressed }) => [
          styles.trigger,
          pressed && { opacity: interaction.pressedOpacity },
        ]}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(true)}
      >
        <View style={styles.titleRow}>
          <Icon size={16} color={iconColor} weight="duotone" />
          <View>
            <Text allowFontScaling={false} style={styles.title}>
              {title}
            </Text>
            {description ? <Text style={styles.description}>{description}</Text> : null}
          </View>
        </View>
        <View style={styles.valueRow}>
          <Text
            allowFontScaling={false}
            style={[styles.valueText, !selectedOption && styles.placeholderText]}
            numberOfLines={1}
          >
            {selectedOption?.label ?? 'Select…'}
          </Text>
          <CaretDownIcon size={16} color={theme.neutral.textMuted} weight="bold" />
        </View>
      </Pressable>
      {children}
      <Dropdown
        visible={open}
        triggerRef={triggerRef}
        onClose={() => setOpen(false)}
        maxHeight={MAX_DROPDOWN_HEIGHT}
      >
        <DropdownOptionList options={options} value={value} onSelect={handleSelect} />
      </Dropdown>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    gap: 4,
    borderRadius: 10,
    padding: 12,
  },
  trigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { color: theme.neutral.textPrimary, fontSize: 13, fontWeight: '900' },
  description: { color: theme.neutral.textSecondary, fontSize: 10, fontWeight: '600' },
  valueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 1,
  },
  valueText: {
    color: theme.neutral.textPrimary,
    fontSize: 11,
    fontWeight: '700',
    flexShrink: 1,
    paddingRight: 5,
  },
  placeholderText: { color: theme.neutral.textMuted },
})
