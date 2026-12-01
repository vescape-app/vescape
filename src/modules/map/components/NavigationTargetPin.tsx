import { CircleIcon, type Icon } from 'phosphor-react-native'
import { StyleSheet, View } from 'react-native'
import Svg, { Path } from 'react-native-svg'

export const NAVIGATION_TARGET_PIN_SIZE = 44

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
        viewBox="0 0 44 44"
      >
        <Path
          d="M22 43.2C16 38.1 5 28 5 18a17 17 0 0 1 34 0c0 10-11 20.1-17 25.2Z"
          fill={fill}
          stroke={color}
          strokeWidth={1.6}
          strokeLinejoin="round"
        />
      </Svg>
      <View style={styles.icon}>
        <IconComponent
          size={17}
          color={iconColor}
          weight={IconComponent === CircleIcon ? 'regular' : 'bold'}
        />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  pin: { width: NAVIGATION_TARGET_PIN_SIZE, height: NAVIGATION_TARGET_PIN_SIZE },
  icon: { position: 'absolute', top: 9.5, left: 0, right: 0, alignItems: 'center' },
})
