import { useContext, type ReactElement } from 'react'
import { IconContext, type Icon, type IconProps, type IconWeight } from 'phosphor-react-native'
import Svg from 'react-native-svg'

const STROKES = { thin: 5.6, light: 8.4, regular: 11.2, bold: 14, duotone: 11.2, fill: 0 }

interface VehicleDrawing {
  weight: IconWeight
  color: IconProps['color']
  stroke: number
  tint: IconProps['color']
  opacity: number
}

export function createVehicleIcon(draw: (drawing: VehicleDrawing) => ReactElement): Icon {
  return function VehicleIcon(props) {
    const context = useContext(IconContext)
    const size = props.size ?? context.size ?? 24
    const color = props.color ?? context.color
    const weight = props.weight ?? context.weight ?? 'regular'
    const mirrored = props.mirrored ?? context.mirrored
    return (
      <Svg
        viewBox="0 0 256 256"
        width={size}
        height={size}
        fill={color}
        style={[context.style, props.style, mirrored && { transform: [{ scaleX: -1 }] }]}
        testID={props.testID}
        accessibilityLabel={props.title}
        aria-labelledby={props.titleId}
      >
        {draw({
          weight,
          color,
          stroke: STROKES[weight],
          tint:
            weight === 'duotone' ? (props.duotoneColor ?? context.duotoneColor ?? color) : 'none',
          opacity: props.duotoneOpacity ?? context.duotoneOpacity ?? 0.2,
        })}
      </Svg>
    )
  }
}
