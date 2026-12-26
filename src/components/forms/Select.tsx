import { useCallback, useRef, useState } from 'react'
import type { View } from 'react-native'
import { StyleSheet } from 'react-native'
import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { CaretDownIcon } from 'phosphor-react-native'

import { interaction, theme } from '@/constants/theme'
import { Dropdown } from '@/components/forms/Dropdown'
import { DropdownOptionList } from '@/components/forms/DropdownOptionList'
import { inputBase } from '@/components/forms/Input'
import { useDisabledControlColors, useResolvedControlColors } from '@/hooks/useTheme'

const MAX_DROPDOWN_HEIGHT = 280

export interface SelectOption<T extends string = string> {
  label: string
  value: T
}

interface SelectProps<T extends string = string> {
  options: SelectOption<T>[]
  value: T
  onChange: (value: T) => void
  placeholder?: string
  disabled?: boolean
  style?: View['props']['style']
  testID?: string
}

export function Select<T extends string = string>({
  options,
  value,
  onChange,
  placeholder = 'Select…',
  disabled = false,
  style,
  testID,
}: SelectProps<T>) {
  const triggerRef = useRef<View>(null)
  const [open, setOpen] = useState(false)
  const [everOpened, setEverOpened] = useState(false)
  const control = useResolvedControlColors()
  const disabledColors = useDisabledControlColors()
  const colors = disabled
    ? {
        background: disabledColors.background,
        border: disabledColors.border,
        text: disabledColors.foreground,
        textMuted: disabledColors.foregroundDim,
      }
    : control

  const selectedOption = options.find((o) => o.value === value)

  const handleSelect = useCallback(
    (optionValue: T) => {
      onChange(optionValue)
      setOpen(false)
    },
    [onChange],
  )

  return (
    <>
      <Touchable
        ref={triggerRef}
        disabled={disabled}
        expanded={open}
        style={[
          styles.trigger,
          {
            backgroundColor: colors.background,
            borderColor: colors.border,
          },
          disabled && styles.triggerDisabled,
          style,
        ]}
        testID={testID}
        onPress={() => {
          setEverOpened(true)
          setOpen(true)
        }}
      >
        <Text
          style={[styles.triggerText, { color: selectedOption ? colors.text : colors.textMuted }]}
        >
          {selectedOption?.label ?? placeholder}
        </Text>
        <CaretDownIcon size={14} color={colors.textMuted} weight="bold" />
      </Touchable>

      {everOpened ? (
        <Dropdown
          visible={open && !disabled}
          triggerRef={triggerRef}
          onClose={() => setOpen(false)}
          maxHeight={MAX_DROPDOWN_HEIGHT}
        >
          <DropdownOptionList
            options={options}
            value={value}
            onSelect={handleSelect}
            {...(testID ? { testID } : {})}
          />
        </Dropdown>
      ) : null}
    </>
  )
}

const styles = StyleSheet.create({
  trigger: {
    ...inputBase,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingVertical: 0,
    height: 42,
  },
  triggerDisabled: {
    opacity: interaction.disabledOpacity,
  },
  triggerText: {
    color: theme.neutral.textPrimary,
    fontSize: 15,
    fontWeight: '600',
    flex: 1,
  },
})
