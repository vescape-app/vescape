import { useState } from 'react'
import { Platform, StyleSheet, View } from 'react-native'
import DateTimePicker from '@expo/ui/community/datetime-picker'

import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { useAccent } from '@/components/controls/accent'
import { inputBase } from '@/components/forms/Input'
import { theme, type ThemeColor } from '@/constants/theme'
import { formatDate } from '@/helpers/time'
import { useResolvedColor, useResolvedControlColors } from '@/hooks/useTheme'
import { useUserPreferences } from '@/hooks/useUserPreferences'

interface DateFieldProps {
  label: string
  value: Date
  onChange: (date: Date) => void
  minimumDate?: Date
  maximumDate?: Date
  accent?: ThemeColor
  testID?: string
}

export function DateField({
  label,
  value,
  onChange,
  minimumDate,
  maximumDate,
  accent,
  testID,
}: DateFieldProps) {
  const control = useResolvedControlColors()
  const accentColor = useResolvedColor(useAccent(accent))
  const { dateFormat } = useUserPreferences()
  const [dialogOpen, setDialogOpen] = useState(false)
  const formattedValue = formatDate(value, dateFormat)

  return (
    <View style={styles.row} testID={testID}>
      <Text style={[styles.label, { color: theme.neutral.textSecondary }]}>{label}</Text>
      {Platform.OS === 'ios' ? (
        <DateTimePicker
          value={value}
          mode="date"
          display="compact"
          accentColor={accentColor}
          minimumDate={minimumDate}
          maximumDate={maximumDate}
          onValueChange={(_event, date) => onChange(date)}
        />
      ) : (
        <>
          <Touchable
            accessibilityLabel={`${label} ${formattedValue}`}
            onPress={() => setDialogOpen(true)}
            style={[
              styles.field,
              { backgroundColor: control.background, borderColor: control.border },
            ]}
          >
            <Text style={[styles.value, { color: control.text }]}>{formattedValue}</Text>
          </Touchable>
          {dialogOpen ? (
            <DateTimePicker
              value={value}
              mode="date"
              presentation="dialog"
              accentColor={accentColor}
              minimumDate={minimumDate}
              maximumDate={maximumDate}
              onValueChange={(_event, date) => {
                setDialogOpen(false)
                onChange(date)
              }}
              onDismiss={() => setDialogOpen(false)}
            />
          ) : null}
        </>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    minHeight: 44,
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
  },
  field: {
    ...inputBase,
    paddingVertical: 8,
  },
  value: {
    fontSize: 15,
    fontWeight: '600',
  },
})
