import { G, Path } from 'react-native-svg'
import { createVehicleIcon } from './createVehicleIcon'

const SHELL =
  'M72 174L60 94Q59 88 63 81L82 51Q86 44 96 44H160Q170 44 174 51L193 81Q197 88 196 94L184 174'
const HANDLE_AND_PEDALS =
  'M99 44V30Q99 18 111 18H145Q157 18 157 30V44M26 166L41 174H72M184 174H215L230 166'
const TIRE = 'M96 134Q96 108 122 108H134Q160 108 160 134V208Q160 234 134 234H122Q96 234 96 208Z'
const ARCH = 'H171V134Q171 97 134 97H122Q85 97 85 134V174Z'
const LIGHT_HOLE = 'M112 66H144a6 6 0 0 1 0 12H112a6 6 0 0 1 0 -12Z'

export const EucIcon = createVehicleIcon(({ weight, color, stroke, tint, opacity }) => (
  <>
    <Path
      d={HANDLE_AND_PEDALS}
      fill="none"
      stroke={color}
      strokeWidth={stroke || 14}
      strokeLinecap="round"
    />
    {weight === 'fill' ? (
      <Path d={SHELL + ARCH + LIGHT_HOLE + TIRE} fillRule="evenodd" />
    ) : (
      <G stroke={color} strokeWidth={stroke} strokeLinecap="round" fill="none">
        <Path d={SHELL} />
        <Path d="M112 74H144M128 142V200" />
        <Path d={TIRE} fill={tint} fillOpacity={opacity} />
      </G>
    )}
  </>
))
