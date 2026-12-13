import type { ThemeColor } from '@/constants/theme'
import { StyleSheet, View } from 'react-native'
import { PointAnnotation } from '@rnmapbox/maps'
import type { Icon } from 'phosphor-react-native'
import { useResolvedColor, useResolvedNeutralColors } from '@/hooks/useTheme'

interface MapPinProps {
  id: string
  coordinate: [number, number]
  color: ThemeColor
  icon?: Icon
  iconColor?: ThemeColor
  onSelected?: () => void
}

export function MapPin({
  id,
  coordinate,
  color,
  icon: IconComponent,
  iconColor,
  onSelected,
}: MapPinProps) {
  const neutral = useResolvedNeutralColors()
  const resolvedColor = useResolvedColor(color)
  const resolvedIconColor = useResolvedColor(iconColor ?? color)

  if (IconComponent) {
    const annotationKey = `${id}-${resolvedColor}-${resolvedIconColor}-${neutral.surface}`
    return (
      <PointAnnotation key={annotationKey} id={id} coordinate={coordinate} onSelected={onSelected}>
        <View collapsable={false} style={styles.iconPinFrame}>
          <View
            style={[
              styles.iconPin,
              { borderColor: resolvedColor, backgroundColor: neutral.surface },
            ]}
          >
            <IconComponent size={12} color={resolvedIconColor} weight="bold" />
          </View>
        </View>
      </PointAnnotation>
    )
  }

  return (
    <PointAnnotation
      key={`${id}-${resolvedColor}-${neutral.surface}`}
      id={id}
      coordinate={coordinate}
      onSelected={onSelected}
    >
      <View
        collapsable={false}
        style={[styles.pin, { backgroundColor: neutral.surface, borderColor: resolvedColor }]}
      >
        <View style={[styles.pinCore, { backgroundColor: resolvedColor }]} />
      </View>
    </PointAnnotation>
  )
}

const styles = StyleSheet.create({
  pin: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 16,
    borderWidth: 3,
  },
  iconPin: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    opacity: 0.78,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconPinFrame: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pinCore: {
    width: 11,
    height: 11,
    borderRadius: 5.5,
  },
})
