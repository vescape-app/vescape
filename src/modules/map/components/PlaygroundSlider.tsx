import { StyleSheet, View } from 'react-native'

import { Text } from '@/components/base/Text'
import { Slider } from '@/components/forms/Slider'
import { theme, type ThemeColor } from '@/constants/theme'

interface PlaygroundSliderProps {
  label: string
  value: number
  min: number
  max: number
  step?: number
  color?: ThemeColor
  format?: (value: number) => string
  onChange: (value: number) => void
}

export function PlaygroundSlider({
  label,
  value,
  min,
  max,
  step = 0.1,
  color = theme.palette.sky.color,
  format,
  onChange,
}: PlaygroundSliderProps) {
  const text = format ? format(value) : value.toFixed(2)

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text variant="caption" tone="secondary" weight="700" mono>
          {label}
        </Text>
        <Text variant="caption" weight="700" mono style={{ color }}>
          {text}
        </Text>
      </View>
      <Slider
        value={value}
        min={min}
        max={max}
        step={step}
        accent={color}
        accessibilityLabel={label}
        onChange={onChange}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  container: { gap: 4 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
})
