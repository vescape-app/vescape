import { Circle, Path } from 'react-native-svg'
import { createVehicleIcon } from './createVehicleIcon'

const DECK = 'M14 83L34 97Q44 104 58 104H198Q212 104 222 97L242 83'
const BATTERY = 'M84 104H172L164 132Q162 139 154 139H102Q94 139 92 132Z'
const WHEEL = 'M-29 0a29 29 0 1 0 58 0a29 29 0 1 0 -58 0ZM-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0Z'

export const ElectricSkateboardIcon = createVehicleIcon(
  ({ weight, color, stroke, tint, opacity }) => (
    <>
      <Path d={DECK} fill="none" stroke={color} strokeWidth={stroke || 16} strokeLinecap="round" />
      <Path
        d={BATTERY}
        fill={weight === 'fill' ? color : tint}
        fillOpacity={weight === 'fill' ? 1 : opacity}
        stroke={color}
        strokeWidth={stroke || 12}
        strokeLinejoin="round"
      />
      {[53, 203].map((x) =>
        weight === 'fill' ? (
          <Path key={x} d={WHEEL} transform={`translate(${x} 153)`} fillRule="evenodd" />
        ) : (
          <Circle key={x} cx={x} cy={153} r={25} fill="none" stroke={color} strokeWidth={stroke} />
        ),
      )}
    </>
  ),
)
