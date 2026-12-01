import { CircleIcon, type Icon } from 'phosphor-react-native'
import { StyleSheet, View } from 'react-native'
import Svg, { Path } from 'react-native-svg'

export const NAVIGATION_TARGET_PIN_SIZE = 40

export function NavigationTargetPin({
  color,
  iconColor = color,
  fill,
  icon: IconComponent = CircleIcon,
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
        viewBox="0 0 40 40"
      >
        <Path
          d="M20 39.2C14.6 34.6 5 25.6 5 16.5a15 15 0 0 1 30 0c0 9.1-9.6 18.1-15 22.7Z"
          fill={fill}
          stroke={color}
          strokeWidth={1.6}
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
  icon: { position: 'absolute', top: 8, left: 0, right: 0, alignItems: 'center' },
})
