import { MinusIcon, PlusIcon } from 'phosphor-react-native'
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'
import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { useAccentColor, useInheritedAccent } from '@/components/controls/accent'
import { SurfaceProvider, useSurfaceColors } from '@/components/controls/surface'
import { inputBase } from '@/components/forms/Input'
import { useResolvedControlColors } from '@/hooks/useTheme'

interface StepperProps {
  value: number
  formatValue?: (value: number) => string
  unit?: string
  min?: number
  max?: number
  step?: number | ((value: number, direction: 1 | -1) => number)
  onChange: (nextValue: number) => void
  fullWidth?: boolean
  style?: StyleProp<ViewStyle>
  testIDPrefix?: string
}

export function Stepper({
  value,
  formatValue,
  unit,
  min,
  max,
  step = 1,
  onChange,
  fullWidth = false,
  style,
  testIDPrefix,
}: StepperProps) {
  const control = useResolvedControlColors()
  const surface = useSurfaceColors('control')
  const inheritedAccent = useInheritedAccent()
  const accentIconColor = useAccentColor(inheritedAccent, 'icon', 'control')
  const iconColor = inheritedAccent ? accentIconColor : surface.icon
  const stepFor = (direction: 1 | -1) =>
    typeof step === 'function' ? step(value, direction) : step
  const decrementValue = min == null ? value - stepFor(-1) : Math.max(min, value - stepFor(-1))
  const incrementValue = max == null ? value + stepFor(1) : Math.min(max, value + stepFor(1))
  const canDecrement = min == null || value > min
  const canIncrement = max == null || value < max

  return (
    <View
      style={[
        styles.stepper,
        { backgroundColor: control.background, borderColor: control.border },
        style,
      ]}
    >
      <SurfaceProvider surface="control">
        <Touchable
          style={[styles.stepperBtn, !canDecrement && styles.stepperBtnDisabled]}
          onPress={() => onChange(decrementValue)}
          disabled={!canDecrement}
          testID={testIDPrefix ? `${testIDPrefix}-decrement` : undefined}
        >
          <MinusIcon size={14} color={iconColor} weight="bold" />
        </Touchable>
        <View style={[styles.valueWrap, fullWidth && styles.fullWidthValueWrap]}>
          <Text style={[styles.stepperValue, { color: surface.text }]}>
            {formatValue ? formatValue(value) : value}
          </Text>
          {unit ? (
            <Text style={[styles.stepperUnit, { color: surface.textMuted }]}>{unit}</Text>
          ) : null}
        </View>
        <Touchable
          style={[styles.stepperBtn, !canIncrement && styles.stepperBtnDisabled]}
          onPress={() => onChange(incrementValue)}
          disabled={!canIncrement}
          testID={testIDPrefix ? `${testIDPrefix}-increment` : undefined}
        >
          <PlusIcon size={14} color={iconColor} weight="bold" />
        </Touchable>
      </SurfaceProvider>
    </View>
  )
}

const styles = StyleSheet.create({
  stepper: {
    ...inputBase,
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 0,
    paddingHorizontal: 0,
    borderWidth: 1,
  },
  stepperBtn: {
    paddingHorizontal: 10,
    alignSelf: 'stretch',
    justifyContent: 'center',
  },
  stepperBtnDisabled: {
    opacity: 0.4,
  },
  valueWrap: {
    minWidth: 31,
    alignItems: 'center',
    paddingHorizontal: 2,
    paddingVertical: 10,
  },
  fullWidthValueWrap: {
    flex: 1,
  },
  stepperValue: {
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
  },
  stepperUnit: {
    fontSize: 11,
    fontWeight: '600',
    marginTop: 0,
    lineHeight: 12,
    textAlign: 'center',
  },
})
