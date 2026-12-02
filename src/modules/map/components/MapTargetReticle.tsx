import type { Icon } from 'phosphor-react-native'
import { StyleSheet, View } from 'react-native'

export function MapTargetReticle({
  color,
  fill,
  icon: IconComponent,
  iconColor = color,
}: {
  color: string
  fill: string
  icon?: Icon
  iconColor?: string
}) {
  return (
    <View style={[styles.lens, { backgroundColor: fill, borderColor: color }]} pointerEvents="none">
      {IconComponent ? (
        <IconComponent size={24} color={iconColor} weight="bold" />
      ) : (
        <View style={[styles.dot, { backgroundColor: color }]} />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  lens: {
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 2,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
})
