import { useEffect, useRef } from 'react'

import type { VirtualBoardState } from '../control.ts'

const TRACK_COLORS = {
  ground: '#12151a',
  minor: '#1c2128',
  major: '#262c35',
  trail: '61, 220, 151',
  engaged: '#3ddc97',
  idle: '#f5b53d',
  wheel: '#0a0c0f',
  text: '#8a919c',
}
const TRAIL_STEP_M = 0.5
const TRAIL_POINTS = 800
const TRAIL_FADE_CHUNK = 40
const GRID_MINOR_M = 5
const GRID_MAJOR_M = 25

interface TrackPose {
  xM: number
  yM: number
  headingDeg: number
  pxPerM: number
}

function drawGrid(context: CanvasRenderingContext2D, pose: TrackPose, reachM: number) {
  const fromX = Math.floor((pose.xM - reachM) / GRID_MINOR_M) * GRID_MINOR_M
  const fromY = Math.floor((pose.yM - reachM) / GRID_MINOR_M) * GRID_MINOR_M
  for (const major of [false, true]) {
    context.beginPath()
    for (let x = fromX; x <= pose.xM + reachM; x += GRID_MINOR_M) {
      if ((Math.round(x) % GRID_MAJOR_M === 0) !== major) continue
      context.moveTo(x, pose.yM - reachM)
      context.lineTo(x, pose.yM + reachM)
    }
    for (let y = fromY; y <= pose.yM + reachM; y += GRID_MINOR_M) {
      if ((Math.round(y) % GRID_MAJOR_M === 0) !== major) continue
      context.moveTo(pose.xM - reachM, y)
      context.lineTo(pose.xM + reachM, y)
    }
    context.strokeStyle = major ? TRACK_COLORS.major : TRACK_COLORS.minor
    context.lineWidth = (major ? 1.5 : 1) / pose.pxPerM
    context.stroke()
  }
}

function drawTrail(context: CanvasRenderingContext2D, trail: TrackPoint[], pxPerM: number) {
  context.lineWidth = 3 / pxPerM
  context.lineCap = 'round'
  context.lineJoin = 'round'
  for (let start = 0; start < trail.length - 1; start += TRAIL_FADE_CHUNK) {
    context.beginPath()
    context.moveTo(trail[start].xM, trail[start].yM)
    for (let i = start + 1; i <= Math.min(start + TRAIL_FADE_CHUNK, trail.length - 1); i++)
      context.lineTo(trail[i].xM, trail[i].yM)
    context.strokeStyle = `rgba(${TRACK_COLORS.trail}, ${(0.15 + (0.75 * start) / trail.length).toFixed(2)})`
    context.stroke()
  }
}

function drawBoardIcon(context: CanvasRenderingContext2D, engaged: boolean, rollDeg: number) {
  context.save()
  context.rotate((Math.max(-30, Math.min(30, rollDeg)) * Math.PI) / 360)
  context.fillStyle = engaged ? TRACK_COLORS.engaged : TRACK_COLORS.idle
  context.beginPath()
  context.roundRect(-7, -22, 14, 44, 6)
  context.fill()
  context.fillStyle = TRACK_COLORS.wheel
  context.beginPath()
  context.roundRect(-5, -8, 10, 16, 3)
  context.fill()
  context.beginPath()
  context.moveTo(0, -34)
  context.lineTo(-6, -26)
  context.lineTo(6, -26)
  context.closePath()
  context.fillStyle = engaged ? TRACK_COLORS.engaged : TRACK_COLORS.idle
  context.fill()
  context.restore()
}

function drawHud(context: CanvasRenderingContext2D, pose: TrackPose, width: number) {
  const headingRad = (pose.headingDeg * Math.PI) / 180
  context.save()
  context.translate(width - 24, 24)
  context.rotate(-headingRad)
  context.fillStyle = TRACK_COLORS.text
  context.beginPath()
  context.moveTo(0, -12)
  context.lineTo(-5, 4)
  context.lineTo(5, 4)
  context.closePath()
  context.fill()
  context.font = '10px ui-sans-serif, system-ui'
  context.textAlign = 'center'
  context.fillText('N', 0, 16)
  context.restore()
  const barM = pose.pxPerM > 8 ? 10 : 25
  context.strokeStyle = TRACK_COLORS.text
  context.lineWidth = 2
  context.beginPath()
  context.moveTo(12, 28)
  context.lineTo(12 + barM * pose.pxPerM, 28)
  context.stroke()
  context.fillStyle = TRACK_COLORS.text
  context.font = '11px ui-sans-serif, system-ui'
  context.textAlign = 'left'
  context.fillText(`${barM} m`, 12, 22)
}

interface TrackPoint {
  xM: number
  yM: number
}

export function useTrackCanvas(state: VirtualBoardState) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const trail = useRef<TrackPoint[]>([])
  const latest = useRef(state)
  latest.current = state

  useEffect(() => {
    const element = canvas.current
    const context = element?.getContext('2d')
    if (!element || !context) return
    const pose: TrackPose = { xM: 0, yM: 0, headingDeg: latest.current.ride.headingDeg, pxPerM: 10 }
    let frame = 0
    let lastMs = performance.now()
    const draw = (nowMs: number) => {
      frame = requestAnimationFrame(draw)
      const dtS = Math.min(0.1, (nowMs - lastMs) / 1000)
      lastMs = nowMs
      const { ride } = latest.current
      const speedMps = ride.speedKmh / 3.6
      const turnDeg = ((ride.headingDeg - pose.headingDeg + 540) % 360) - 180
      pose.headingDeg = (pose.headingDeg + turnDeg * Math.min(1, dtS * 12) + 360) % 360
      const headingRad = (pose.headingDeg * Math.PI) / 180
      pose.xM += Math.sin(headingRad) * speedMps * dtS
      pose.yM += Math.cos(headingRad) * speedMps * dtS
      const points = trail.current
      const last = points.at(-1)
      if (!last || Math.hypot(pose.xM - last.xM, pose.yM - last.yM) >= TRAIL_STEP_M) {
        points.push({ xM: pose.xM, yM: pose.yM })
        if (points.length > TRAIL_POINTS) points.shift()
      }
      const targetPxPerM = 12 - Math.min(Math.abs(speedMps), 12) * 0.6
      pose.pxPerM += (targetPxPerM - pose.pxPerM) * Math.min(1, dtS * 1.5)

      const dpr = window.devicePixelRatio || 1
      const width = element.clientWidth
      const height = element.clientHeight
      if (
        element.width !== Math.round(width * dpr) ||
        element.height !== Math.round(height * dpr)
      ) {
        element.width = Math.round(width * dpr)
        element.height = Math.round(height * dpr)
      }
      context.setTransform(dpr, 0, 0, dpr, 0, 0)
      context.fillStyle = TRACK_COLORS.ground
      context.fillRect(0, 0, width, height)
      context.save()
      context.translate(width / 2, height * 0.5)
      context.scale(pose.pxPerM, -pose.pxPerM)
      context.rotate(headingRad)
      context.translate(-pose.xM, -pose.yM)
      drawGrid(context, pose, Math.hypot(width, height) / pose.pxPerM)
      drawTrail(context, points, pose.pxPerM)
      context.restore()
      context.save()
      context.translate(width / 2, height * 0.5)
      drawBoardIcon(context, ride.state === 1 || ride.state === 2, ride.rollDeg)
      context.restore()
      drawHud(context, pose, width)
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [])

  return { canvas, clear: () => (trail.current.length = 0) }
}
