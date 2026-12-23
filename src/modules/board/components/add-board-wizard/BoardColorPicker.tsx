import * as Haptics from 'expo-haptics'
import { Pressable, StyleSheet, View } from 'react-native'

import { personalizationColorOptions, type ThemeColor } from '@/constants/theme'
import { useResolvedColor, useResolvedNeutralColors } from '@/hooks/useTheme'

import type { RailColorId } from '@/modules/board/lib/railColor'

const RAIL_COLORS = personalizationColorOptions

export function BoardColorPicker({
  railColorId,
  onRailColorChange,
}: {
  railColorId: RailColorId
  onRailColorChange: (id: RailColorId) => void
}) {
  return (
    <View style={styles.colors} accessibilityRole="radiogroup">
      {RAIL_COLORS.map((color) => (
        <ColorSwatch
          key={color.id}
          color={color.value}
          label={`${'label' in color ? color.label : color.id} rails`}
          selected={color.id === railColorId}
          onPress={() => {
            onRailColorChange(color.id)
            void Haptics.selectionAsync()
          }}
        />
      ))}
    </View>
  )
}

function ColorSwatch({
  color,
  label,
  selected,
  onPress,
}: {
  color: ThemeColor
  label: string
  selected: boolean
  onPress: () => void
}) {
  const neutral = useResolvedNeutralColors()
  const swatchColor = useResolvedColor(color)
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      style={({ pressed }) => [
        styles.colorTarget,
        { borderColor: selected ? swatchColor : neutral.border },
        pressed && styles.pressed,
      ]}
    >
      <View style={[styles.colorSwatch, { backgroundColor: swatchColor }]} />
    </Pressable>
  )
}

const styles = StyleSheet.create({
  colors: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    width: '100%',
    maxWidth: 300,
    alignSelf: 'center',
  },
  colorTarget: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  colorSwatch: { width: 22, height: 22, borderRadius: 11 },
  pressed: { opacity: 0.7 },
})
