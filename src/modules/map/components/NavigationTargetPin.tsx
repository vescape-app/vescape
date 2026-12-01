import { DotIcon, type Icon } from 'phosphor-react-native'
import { StyleSheet, View } from 'react-native'
import Svg, { Path } from 'react-native-svg'

export const NAVIGATION_TARGET_PIN_SIZE = 36

export function NavigationTargetPin({
  color,
  iconColor = color,
  fill,
  icon: IconComponent = DotIcon,
}: {
  color: string
  iconColor?: string
  fill: string
  icon?: Icon
}) {
  return (
    <View style={styles.pin} pointerEvents="none">
      <Svg
        width={NAVIGATION_TARGET_PIN_SIZE}
        height={NAVIGATION_TARGET_PIN_SIZE}
        viewBox="0 0 36 36"
      >
        <Path
          d="M18 34.75C14 31 5.5 22.8 5.5 14.5a12.5 12.5 0 0 1 25 0C30.5 22.8 22 31 18 34.75Z"
          fill={fill}
          stroke={color}
          strokeWidth={2.5}
          strokeLinejoin="round"
        />
      </Svg>
      <View style={styles.icon}>
        <IconComponent size={17} color={iconColor} weight="bold" />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  pin: { width: NAVIGATION_TARGET_PIN_SIZE, height: NAVIGATION_TARGET_PIN_SIZE },
  icon: { position: 'absolute', top: 6, left: 0, right: 0, alignItems: 'center' },
})
