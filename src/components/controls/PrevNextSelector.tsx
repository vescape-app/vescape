import { CaretLeftIcon, CaretRightIcon } from 'phosphor-react-native'
import type { ReactNode } from 'react'
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'
import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { SurfaceProvider, useSurfaceColors } from '@/components/controls/surface'

import { interaction, theme } from '@/constants/theme'

interface PrevNextSelectorProps {
  label: string
  onPrevious: () => void
  onNext: () => void
  onSelect?: () => void
  selectControl?: ReactNode
  previousDisabled?: boolean
  nextDisabled?: boolean
  accessibilityLabel?: string
  style?: StyleProp<ViewStyle>
  previousTestID?: string
  nextTestID?: string
}

export function PrevNextSelector({
  label,
  onPrevious,
  onNext,
  onSelect,
  selectControl,
  previousDisabled = false,
  nextDisabled = false,
  accessibilityLabel = 'Select item',
  style,
  previousTestID,
  nextTestID,
}: PrevNextSelectorProps) {
  const controlSurface = useSurfaceColors('control')

  return (
    <View style={[styles.container, style]}>
      <SurfaceProvider surface="control">
        <NavButton
          label="Previous"
          disabled={previousDisabled}
          onPress={onPrevious}
          testID={previousTestID}
          icon={<CaretLeftIcon size={22} color={controlSurface.icon} weight="bold" />}
        />
        <View style={styles.divider} />
        {selectControl ? (
          <View style={styles.select}>{selectControl}</View>
        ) : (
          <Touchable
            accessibilityLabel={accessibilityLabel}
            disabled={!onSelect}
            onPress={onSelect}
            feedback="control"
            style={styles.select}
          >
            <Text style={[styles.selectText, { color: controlSurface.text }]} numberOfLines={1}>
              {label}
            </Text>
          </Touchable>
        )}
        <View style={styles.divider} />
        <NavButton
          label="Next"
          disabled={nextDisabled}
          onPress={onNext}
          testID={nextTestID}
          icon={<CaretRightIcon size={22} color={controlSurface.icon} weight="bold" />}
        />
      </SurfaceProvider>
    </View>
  )
}

function NavButton({
  label,
  icon,
  disabled,
  onPress,
  testID,
}: {
  label: string
  icon: ReactNode
  disabled: boolean
  onPress: () => void
  testID?: string
}) {
  return (
    <Touchable
      testID={testID}
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      android_ripple={interaction.rippleBorderless}
      style={[styles.navButton, disabled && styles.disabled]}
    >
      {icon}
    </Touchable>
  )
}

const styles = StyleSheet.create({
  container: {
    height: 54,
    minWidth: 220,
    maxWidth: 320,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 27,
    borderWidth: 1,
    borderColor: theme.control.border,
    backgroundColor: theme.control.background,
    overflow: 'hidden',
  },
  navButton: {
    width: 54,
    height: 54,
    alignItems: 'center',
    justifyContent: 'center',
  },
  divider: {
    width: 1,
    height: 24,
    backgroundColor: theme.control.divider,
  },
  select: {
    flex: 1,
    height: 54,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  selectText: {
    fontSize: 13,
    fontWeight: '800',
  },
  disabled: {
    opacity: 0.35,
  },
})
