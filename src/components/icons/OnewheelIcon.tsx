import { Circle, Path } from 'react-native-svg'
import { createVehicleIcon } from './createVehicleIcon'

const RAIL =
  'M17.708 113H238.292A6 6 0 0 1 243.658 121.683L234.658 139.683A6 6 0 0 1 229.292 143H26.708A6 6 0 0 1 21.342 139.683L12.342 121.683A6 6 0 0 1 17.708 113Z'
const HUB_HOLES = 'M109 128a6 6 0 1 0 12 0a6 6 0 1 0 -12 0ZM135 128a6 6 0 1 0 12 0a6 6 0 1 0 -12 0Z'
function tirePath(stroke: number) {
  const halfStroke = stroke === 0 ? 5.6 : stroke / 2
  const outer = 52 + halfStroke
  const inner = 52 - halfStroke
  const cut = 15 + halfStroke + 6.4
  const x = Math.sqrt(outer ** 2 - cut ** 2)
  const y = 128 - cut
  const arc = `M${128 - x} ${y}A${outer} ${outer} 0 0 1 ${128 + x} ${y}`
  if (stroke === 0) return arc + 'Z'
  const inset = Math.sqrt(inner ** 2 - cut ** 2)
  return `${arc}H${128 + inset}A${inner} ${inner} 0 0 0 ${128 - inset} ${y}Z`
}

export const OnewheelIcon = createVehicleIcon(({ weight, color, stroke, tint, opacity }) => {
  const tire = tirePath(stroke)
  return (
    <>
      <Path d={tire} />
      <Path d={tire} transform="translate(0 256) scale(1 -1)" />
      {weight === 'fill' ? (
        <Path d={RAIL + HUB_HOLES} fillRule="evenodd" />
      ) : (
        <>
          <Path d={RAIL} stroke={color} strokeWidth={stroke} fill={tint} fillOpacity={opacity} />
          <Circle cx={115} cy={128} r={stroke / 2} />
          <Circle cx={141} cy={128} r={stroke / 2} />
        </>
      )}
    </>
  )
})
