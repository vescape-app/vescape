import { useMemo } from 'react'
import { Canvas, Group, Path, Skia } from '@shopify/react-native-skia'
import { useSharedValue } from 'react-native-reanimated'

import { theme, type ThemeColor } from '@/constants/theme'
import { useResolvedColor } from '@/hooks/useTheme'
import { BoardAttitudeIndicator } from '@/modules/board/components/BoardAttitudeIndicator'
import { ATTITUDE_EXTENT, TIRE_RADIUS } from '@/modules/board/lib/boardAttitudeGeometry'
import { railColorOption } from '@/modules/board/lib/railColor'
import { railPreset, railSideFace } from '@/modules/board/lib/railPresets'

function SimpleBoardModelPreview({
  railId,
  railColorId,
  color: colorOverride,
  size,
}: {
  railId?: string
  railColorId?: string
  color?: ThemeColor
  size: number
}) {
  const preset = railPreset(railId)
  const color = useResolvedColor(colorOverride ?? railColorOption(railColorId).value)
  const fill = useResolvedColor(theme.neutral.surfaceDeep)
  const paths = useMemo(() => {
    const tire = Skia.Path.Make()
    tire.addCircle(0, 0, TIRE_RADIUS)
    const railFace = railSideFace(railId, undefined, preset.thickness, preset.pointThicknesses)
    const rail = Skia.Path.Make()
    rail.moveTo(railFace[0][0], railFace[0][1])
    for (let i = 1; i < railFace.length; i++) rail.lineTo(railFace[i][0], railFace[i][1])
    rail.close()
    return { tire, rail }
  }, [railId, preset.thickness, preset.pointThicknesses])
  const scale = size / ATTITUDE_EXTENT
  const stroke = 1 / scale

  return (
    <Canvas style={{ width: size, height: size }}>
      <Group transform={[{ translateX: size / 2 }, { translateY: size / 2 }, { scale }]}>
        <Path path={paths.tire} color={fill} />
        <Path path={paths.tire} color={color} style="stroke" strokeWidth={stroke} />
        <Group transform={[{ scaleY: -1 }]}>
          <Path path={paths.rail} color={fill} />
          <Path
            path={paths.rail}
            color={color}
            style="stroke"
            strokeWidth={stroke}
            strokeJoin="round"
          />
        </Group>
      </Group>
    </Canvas>
  )
}

function AttitudeBoardModelPreview({
  railId,
  railColorId,
  size,
  rollDegrees,
}: {
  railId?: string
  railColorId?: string
  size: number
  rollDegrees: number
}) {
  const pitch = useSharedValue<number | null>(0)
  const roll = useSharedValue<number | null>(rollDegrees)

  return (
    <BoardAttitudeIndicator
      pitch={pitch}
      roll={roll}
      railId={railId}
      railColorId={railColorId}
      size={size}
    />
  )
}

export function BoardModelPreview({
  railId,
  railColorId,
  color,
  size,
  rollDegrees = 25,
  simple = false,
}: {
  railId?: string
  railColorId?: string
  color?: ThemeColor
  size: number
  rollDegrees?: number
  simple?: boolean
}) {
  if (simple) {
    return (
      <SimpleBoardModelPreview
        railId={railId}
        railColorId={railColorId}
        color={color}
        size={size}
      />
    )
  }
  return (
    <AttitudeBoardModelPreview
      railId={railId}
      railColorId={railColorId}
      size={size}
      rollDegrees={rollDegrees}
    />
  )
}
