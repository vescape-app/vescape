import { Circle, G, Path } from 'react-native-svg'
import { createVehicleIcon } from './createVehicleIcon'

const SEAT = 'M30 74Q26 64 36 64H48L60 75H110Q125 75 130 96H44Q37 96 35 90Z'
const BATTERY = 'M104 178H139L175 74L130 96Z'
const FRAME = 'M52 178H104L73 96M204 178L166 42H139'
const TIRE = 'M-44 0a44 44 0 1 0 88 0a44 44 0 1 0 -88 0ZM-19 0a19 19 0 1 0 38 0a19 19 0 1 0 -38 0Z'

export const MiniBikeIcon = createVehicleIcon(({ weight, color, stroke, tint, opacity }) => (
  <>
    {[52, 204].map((x) => (
      <G key={x} x={x} y={178}>
        {weight === 'fill' ? (
          <Path d={TIRE} fillRule="evenodd" />
        ) : (
          <Circle r={39} fill="none" stroke={color} strokeWidth={stroke} />
        )}
        <Circle r={10} />
      </G>
    ))}
    <G
      stroke={color}
      strokeWidth={stroke || 14}
      strokeLinecap="round"
      strokeLinejoin="round"
      fill="none"
    >
      <Path d={FRAME} />
      <Path
        d={SEAT + BATTERY}
        fill={weight === 'fill' ? color : tint}
        fillOpacity={weight === 'fill' ? 1 : opacity}
      />
    </G>
  </>
))
