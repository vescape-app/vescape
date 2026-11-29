export const ATTITUDE_EXTENT = 480
export const TIRE_RADIUS = 78
export const TIRE_HALF_WIDTH = 43
export const RAIL_HALF_WIDTH = 64
export const RAIL_THICKNESS = 24

export type AttitudeMatrix = [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
]

export function curvedDeckMatrix(
  rollDegrees: number | null,
  x0: number,
  x1: number,
  height0: number,
  height1: number,
  baseHeight: number,
  yawDegrees = 0,
): AttitudeMatrix {
  'worklet'
  const angle = (((rollDegrees ?? 0) % 360) * Math.PI) / 180
  const sin = Math.sin(angle)
  const cos = Math.cos(angle)
  const yaw = (yawDegrees * Math.PI) / 180
  const slope = (height1 - height0) / (x1 - x0)
  return [
    Math.cos(yaw),
    Math.sin(yaw),
    0,
    slope * cos,
    -sin,
    (baseHeight + height0 - slope * x0) * cos,
    0,
    0,
    1,
  ]
}

export function endOnTirePose(rollDegrees: number | null, yawDegrees: number | null) {
  'worklet'
  const roll = ((rollDegrees ?? 0) * Math.PI) / 180
  const yaw = ((yawDegrees ?? 0) * Math.PI) / 180
  const rawCos = Math.cos(yaw)
  const cos = Math.abs(rawCos) < 1e-8 ? 0 : rawCos
  return {
    matrix: [Math.sin(yaw), 0, 0, -Math.sin(roll), Math.cos(roll), 0, 0, 0, 1] as AttitudeMatrix,
    opacity: Math.max(0, 1 - Math.abs(cos) / 0.05),
  }
}

function plane(yScale: number, yOffset = 0, xScale = 1, xOffset = 0): AttitudeMatrix {
  'worklet'
  return [xScale, 0, xOffset, 0, yScale, yOffset, 0, 0, 1]
}

export function boardAttitudePose(
  rollDegrees: number | null,
  railThickness = RAIL_THICKNESS,
  leftThickness = railThickness,
  rightThickness = railThickness,
  yawDegrees = 0,
  leftCapX = -197,
  rightCapX = 197,
  capLength = 21,
) {
  'worklet'
  const roll = rollDegrees != null && Number.isFinite(rollDegrees) ? rollDegrees : 0
  const angle = (roll % 360) * (Math.PI / 180)
  const rawSin = Math.sin(angle)
  const rawCos = Math.cos(angle)
  const sin = Math.abs(rawSin) < 1e-8 ? 0 : rawSin
  const cos = Math.abs(rawCos) < 1e-8 ? 0 : rawCos
  const rawYawSin = Math.sin((yawDegrees * Math.PI) / 180)
  const rawYawCos = Math.cos((yawDegrees * Math.PI) / 180)
  const yawSin = Math.abs(rawYawSin) < 1e-8 ? 0 : rawYawSin
  const yawCos = Math.abs(rawYawCos) < 1e-8 ? 0 : rawYawCos
  const nearSide = cos < 0 ? 1 : -1
  const nearTireY = -nearSide * TIRE_HALF_WIDTH * sin
  const farWidth = -nearSide * RAIL_HALF_WIDTH
  const nearWidth = -farWidth
  const nearTireWidth = nearSide * TIRE_HALF_WIDTH
  const farTireWidth = -nearTireWidth
  const radiusY = Math.abs(cos)
  const farDirectionX = -nearSide * yawSin
  const farDirectionY = nearSide * sin
  const normalX = radiusY * farDirectionX
  const normalY = yawCos * farDirectionY
  const length = Math.hypot(normalX, normalY)
  const tangentX = length ? -normalY / length : 1
  const tangentY = length ? normalX / length : 0
  return {
    farRail: plane(-cos, nearSide * RAIL_HALF_WIDTH * sin, yawCos, farWidth * yawSin),
    nearRail: plane(-cos, -nearSide * RAIL_HALF_WIDTH * sin, yawCos, nearWidth * yawSin),
    nearTire: plane(Math.abs(cos), nearTireY, yawCos, nearTireWidth * yawSin),
    farTire: plane(Math.abs(cos), -nearTireY, yawCos, farTireWidth * yawSin),
    farTireArc: [
      yawCos * tangentX,
      -yawCos * tangentY,
      farTireWidth * yawSin,
      radiusY * tangentY,
      radiusY * tangentX,
      -nearTireY,
      0,
      0,
      1,
    ] as AttitudeMatrix,
    tread: [
      yawCos * tangentX,
      farDirectionX,
      0,
      radiusY * tangentY,
      farDirectionY,
      0,
      0,
      0,
      1,
    ] as AttitudeMatrix,
    edgeOn: [yawCos, yawSin, 0, 0, -sin, 0, 0, 0, 1] as AttitudeMatrix,
    top: [yawCos, yawSin, 0, 0, -sin, -(railThickness / 2) * cos, 0, 0, 1] as AttitudeMatrix,
    bottom: [yawCos, yawSin, 0, 0, -sin, (railThickness / 2) * cos, 0, 0, 1] as AttitudeMatrix,
    rightCap: [
      yawCos,
      yawSin,
      rightCapX * yawCos,
      (-rightThickness / capLength) * cos,
      -sin,
      (rightThickness / 2) * cos,
      0,
      0,
      1,
    ] as AttitudeMatrix,
    leftCap: [
      -yawCos,
      yawSin,
      leftCapX * yawCos,
      (-leftThickness / capLength) * cos,
      -sin,
      (leftThickness / 2) * cos,
      0,
      0,
      1,
    ] as AttitudeMatrix,
    edgeOnOpacity: Math.max(0, 1 - Math.abs(cos) / 0.03),
    topVisible: sin >= 0 ? 1 : 0,
    bottomVisible: sin < 0 ? 1 : 0,
  }
}
