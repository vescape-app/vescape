import { useCallback, useEffect, useRef, useState } from 'react'

import type { ConfigWriteMode } from '../../board.ts'
import type { ScenarioName, VirtualBoardState } from '../../control.ts'
import { useRideInput, useServer, type Send } from '../app.tsx'
import {
  CellBank,
  ConnectPopover,
  HeelHoldPad,
  ImuControlsBlock,
  LinkControlsBlock,
  PowerControlsBlock,
  ScenariosPopover,
  ThermalControlsBlock,
  TrafficPopover,
  WRITE_MODE_SHORT,
  clamp,
  isEngaged,
  isFaultState,
  stateLabel,
  tempTone,
} from './neon-shared.tsx'

type ZoneId =
  'home' | 'hill' | 'cobbles' | 'desert' | 'oasis' | 'beacon' | 'charger' | 'tunnel' | 'jammer'
type InspectorTab = 'power' | 'thermal' | 'imu' | 'link'
type OverlayKind =
  null | 'connect' | 'scenarios' | 'traffic' | { kind: 'zone'; tab: InspectorTab; zoneId?: ZoneId }

interface ZoneDef {
  id: ZoneId
  label: string
  sub: string
  xM: number
  yM: number
  radiusM: number
  color: string
  tab: InspectorTab
}

const ZONES: ZoneDef[] = [
  {
    id: 'home',
    label: 'HOME PAD',
    sub: 'clean tarmac',
    xM: 0,
    yM: 0,
    radiusM: 9.5,
    color: '#3ddc97',
    tab: 'power',
  },
  {
    id: 'hill',
    label: 'STEEP HILL',
    sub: '±14% slope',
    xM: 0,
    yM: 33,
    radiusM: 11.5,
    color: '#f5b53d',
    tab: 'imu',
  },
  {
    id: 'cobbles',
    label: 'COBBLES',
    sub: 'bumps + IMU',
    xM: 34,
    yM: 25,
    radiusM: 11,
    color: '#fb923c',
    tab: 'imu',
  },
  {
    id: 'desert',
    label: 'HEAT DESERT',
    sub: '25× heat · 40°C',
    xM: 46,
    yM: -3,
    radiusM: 12,
    color: '#ff5d5d',
    tab: 'thermal',
  },
  {
    id: 'oasis',
    label: 'ICE BATH',
    sub: 'cool down',
    xM: 29,
    yM: -30,
    radiusM: 10.5,
    color: '#38bdf8',
    tab: 'thermal',
  },
  {
    id: 'beacon',
    label: 'CONFIG BEACON',
    sub: 'write fault',
    xM: 0,
    yM: -34,
    radiusM: 10.5,
    color: '#a78bfa',
    tab: 'link',
  },
  {
    id: 'charger',
    label: 'CHARGE DOCK',
    sub: '4 A charger',
    xM: -31,
    yM: -28,
    radiusM: 11,
    color: '#2dd4bf',
    tab: 'power',
  },
  {
    id: 'tunnel',
    label: 'DEAD TUNNEL',
    sub: 'out of range',
    xM: -46,
    yM: -2,
    radiusM: 11.5,
    color: '#f43f5e',
    tab: 'link',
  },
  {
    id: 'jammer',
    label: 'RF JAMMER',
    sub: 'flaky link',
    xM: -34,
    yM: 25,
    radiusM: 11,
    color: '#f59e0b',
    tab: 'link',
  },
]

const SCENARIO_TARGET_ZONE: Partial<Record<ScenarioName, ZoneId>> = {
  reset: 'home',
  overheat: 'desert',
  'rough-road': 'cobbles',
  charging: 'charger',
  'out-of-range': 'tunnel',
  'flaky-link': 'jammer',
  'drop-and-refuse': 'jammer',
  'slow-handshake': 'jammer',
  'write-timeout': 'beacon',
  'write-unapplied': 'beacon',
  'write-ack-lost': 'beacon',
  'write-drop-link': 'beacon',
  'weak-cell': 'charger',
}

interface WorldPose {
  xM: number
  yM: number
  headingDeg: number
  camX: number
  camY: number
  pxPerM: number
}

interface TetherState {
  originX: number
  originY: number
  curX: number
  curY: number
  throttle: number
  carve: number
}

function zoneAt(xM: number, yM: number): ZoneDef | null {
  for (const zone of ZONES) {
    if (Math.hypot(xM - zone.xM, yM - zone.yM) <= zone.radiusM) return zone
  }
  return null
}

function MiniAttitude(props: {
  pitchDeg: number
  rollDeg: number
  speedKmh: number
  engaged: boolean
}) {
  const pitch = clamp(props.pitchDeg, -35, 35)
  const roll = clamp(props.rollDeg, -45, 45)
  return (
    <svg className="neon-mini-att" viewBox="-48 -24 96 48" aria-label="board pitch and roll">
      <line x1="-42" y1="14" x2="42" y2="14" stroke="rgba(255,255,255,0.14)" strokeWidth="1" />
      <g transform={`translate(-16, 6) rotate(${-pitch})`}>
        <rect
          x="-22"
          y="-2.5"
          width="44"
          height="5"
          rx="2.5"
          fill={props.engaged ? '#3ddc97' : '#8a919c'}
        />
        <circle r="7.5" fill="#11161e" stroke="#475569" strokeWidth="2" />
      </g>
      <g transform={`translate(28, 12) rotate(${roll})`}>
        <rect
          x="-12"
          y="-13"
          width="24"
          height="4"
          rx="2"
          fill={props.engaged ? '#3ddc97' : '#8a919c'}
        />
        <rect
          x="-4.5"
          y="-12"
          width="9"
          height="12"
          rx="4"
          fill="#11161e"
          stroke="#475569"
          strokeWidth="1.8"
        />
      </g>
    </svg>
  )
}

export function WorldPrototype() {
  const { state, online, send } = useServer()
  const controls = useRideInput(send, state)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const latestState = useRef(state)
  latestState.current = state

  const [overlay, setOverlay] = useState<OverlayKind>(null)
  const [zonesAuto, setZonesAuto] = useState(true)
  const [activeZoneId, setActiveZoneId] = useState<ZoneId | null>('home')
  const [beaconMode, setBeaconMode] = useState<ConfigWriteMode>('timeout')
  const [hoverZoneId, setHoverZoneId] = useState<ZoneId | null>(null)

  const zonesAutoRef = useRef(zonesAuto)
  zonesAutoRef.current = zonesAuto
  const beaconModeRef = useRef(beaconMode)
  beaconModeRef.current = beaconMode
  const activeZoneRef = useRef<ZoneId | null>('home')
  const hoverZoneRef = useRef<ZoneId | null>(null)
  hoverZoneRef.current = hoverZoneId

  const poseRef = useRef<WorldPose>({
    xM: 0,
    yM: 0,
    headingDeg: 0,
    camX: 0,
    camY: 0,
    pxPerM: 6.5,
  })
  const trailRef = useRef<Array<{ xM: number; yM: number }>>([])
  const dragModeRef = useRef<
    | null
    | { kind: 'board'; pointerId: number; moved: boolean; startX: number; startY: number }
    | { kind: 'tether'; pointerId: number; tether: TetherState; moved: boolean }
  >(null)
  const lastTetherSendRef = useRef(0)

  const applyZoneExit = useCallback(
    (zoneId: ZoneId | null) => {
      if (!zoneId || !zonesAutoRef.current) return
      switch (zoneId) {
        case 'hill':
          send({ type: 'settings', settings: { slopePct: 0 } })
          break
        case 'cobbles':
          send({ type: 'overrides', overrides: { bumpsDeg: 0, imuNoiseDeg: 0 } })
          break
        case 'desert':
          send({ type: 'settings', settings: { heatMultiplier: 1, ambientC: 20 } })
          break
        case 'oasis':
          send({ type: 'settings', settings: { ambientC: 20 } })
          break
        case 'beacon':
          send({ type: 'faults', faults: { configWrite: 'ack' } })
          break
        case 'charger':
          send({ type: 'settings', settings: { chargerA: 0 } })
          break
        case 'tunnel':
          send({ type: 'faults', faults: { inRange: true } })
          break
        case 'jammer':
          send({
            type: 'faults',
            faults: {
              latencyMs: 0,
              jitterMs: 0,
              dropPercent: 0,
              corruptPercent: 0,
              fragmentBytes: 0,
            },
          })
          break
      }
    },
    [send],
  )

  const applyZoneEnter = useCallback(
    (zoneId: ZoneId | null, headingDeg: number) => {
      if (!zoneId || !zonesAutoRef.current) return
      switch (zoneId) {
        case 'hill': {
          const rad = (headingDeg * Math.PI) / 180
          const slope = Math.cos(rad) >= -0.2 ? 14 : -14
          send({ type: 'settings', settings: { slopePct: slope } })
          break
        }
        case 'cobbles':
          send({ type: 'overrides', overrides: { bumpsDeg: 6, imuNoiseDeg: 0.4 } })
          break
        case 'desert':
          send({ type: 'settings', settings: { heatMultiplier: 25, ambientC: 40 } })
          break
        case 'oasis':
          send({ type: 'cool-down' })
          send({ type: 'settings', settings: { heatMultiplier: 1, ambientC: 15 } })
          break
        case 'beacon':
          send({ type: 'faults', faults: { configWrite: beaconModeRef.current } })
          break
        case 'charger':
          send({ type: 'settings', settings: { chargerA: 4 } })
          break
        case 'tunnel':
          send({ type: 'faults', faults: { inRange: false } })
          break
        case 'jammer':
          send({
            type: 'faults',
            faults: {
              latencyMs: 80,
              jitterMs: 150,
              dropPercent: 10,
              corruptPercent: 3,
              fragmentBytes: 20,
            },
          })
          break
      }
    },
    [send],
  )

  const transitionZone = useCallback(
    (nextZone: ZoneId | null) => {
      const prev = activeZoneRef.current
      if (prev === nextZone) return
      activeZoneRef.current = nextZone
      setActiveZoneId(nextZone)
      applyZoneExit(prev)
      applyZoneEnter(nextZone, poseRef.current.headingDeg)
    },
    [applyZoneEnter, applyZoneExit],
  )

  const warpToZone = useCallback(
    (zoneId: ZoneId, triggerEffects = true) => {
      const zone = ZONES.find((z) => z.id === zoneId)
      if (!zone) return
      poseRef.current.xM = zone.xM
      poseRef.current.yM = zone.yM
      trailRef.current = [{ xM: zone.xM, yM: zone.yM }]
      if (triggerEffects) {
        transitionZone(zone.id)
      } else {
        activeZoneRef.current = zone.id
        setActiveZoneId(zone.id)
      }
    },
    [transitionZone],
  )

  const handleReset = useCallback(() => {
    controls.reset()
    warpToZone('home', false)
  }, [controls, warpToZone])

  const handleScenario = useCallback(
    (name: ScenarioName) => {
      send({ type: 'scenario', name })
      const target = SCENARIO_TARGET_ZONE[name]
      if (target) warpToZone(target, false)
    },
    [send, warpToZone],
  )

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOverlay(null)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])

  const screenToWorld = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current
    if (!canvas) return { xM: 0, yM: 0 }
    const rect = canvas.getBoundingClientRect()
    const sx = clientX - rect.left
    const sy = clientY - rect.top
    const pose = poseRef.current
    const cx = rect.width / 2
    const cy = rect.height * 0.49
    return {
      xM: pose.camX + (sx - cx) / pose.pxPerM,
      yM: pose.camY - (sy - cy) / pose.pxPerM,
    }
  }

  const worldToScreen = (
    xM: number,
    yM: number,
    width: number,
    height: number,
    pose: WorldPose,
  ) => ({
    x: width / 2 + (xM - pose.camX) * pose.pxPerM,
    y: height * 0.49 - (yM - pose.camY) * pose.pxPerM,
  })

  const ready = state !== null

  useEffect(() => {
    if (!ready) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let raf = 0
    let lastMs = performance.now()
    let lastHillSign = 0

    const draw = (nowMs: number) => {
      raf = requestAnimationFrame(draw)
      const dtS = Math.min(0.08, (nowMs - lastMs) / 1000)
      lastMs = nowMs
      const st = latestState.current
      if (!st) return

      const pose = poseRef.current
      const { ride, board, settings, overrides, input } = st
      const speedMps = ride.speedKmh / 3.6

      if (dragModeRef.current?.kind !== 'board') {
        const turnDeg = ((ride.headingDeg - pose.headingDeg + 540) % 360) - 180
        pose.headingDeg = (pose.headingDeg + turnDeg * Math.min(1, dtS * 12) + 360) % 360
        const rad = (pose.headingDeg * Math.PI) / 180
        pose.xM += Math.sin(rad) * speedMps * dtS
        pose.yM += Math.cos(rad) * speedMps * dtS
        const currentZone = zoneAt(pose.xM, pose.yM)
        const nextId = currentZone?.id ?? null
        if (nextId !== activeZoneRef.current) {
          transitionZone(nextId)
        } else if (nextId === 'hill' && zonesAutoRef.current && Math.abs(speedMps) > 0.6) {
          const sign = Math.cos(rad) >= 0 ? 1 : -1
          if (sign !== lastHillSign) {
            lastHillSign = sign
            send({ type: 'settings', settings: { slopePct: sign * 14 } })
          }
        }
      }

      const trail = trailRef.current
      const tail = trail.at(-1)
      if (!tail || Math.hypot(pose.xM - tail.xM, pose.yM - tail.yM) >= 0.45) {
        trail.push({ xM: pose.xM, yM: pose.yM })
        if (trail.length > 520) trail.shift()
      }

      const dpr = window.devicePixelRatio || 1
      const width = canvas.clientWidth
      const height = canvas.clientHeight
      if (width === 0 || height === 0) return
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr)
        canvas.height = Math.round(height * dpr)
      }

      const fitX = (width - 80) / 132
      const fitY = (height - 205) / 98
      const targetScale = clamp(Math.min(fitX, fitY), 3.2, 8.2)
      pose.pxPerM += (targetScale - pose.pxPerM) * Math.min(1, dtS * 5)

      const distFromOrigin = Math.hypot(pose.xM, pose.yM)
      const targetCamX = distFromOrigin > 52 ? pose.xM * 0.65 : pose.xM * 0.14
      const targetCamY = distFromOrigin > 42 ? pose.yM * 0.65 : pose.yM * 0.14
      pose.camX += (targetCamX - pose.camX) * Math.min(1, dtS * 4)
      pose.camY += (targetCamY - pose.camY) * Math.min(1, dtS * 4)

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      const bgGrad = ctx.createRadialGradient(
        width * 0.5,
        height * 0.48,
        40,
        width * 0.5,
        height * 0.48,
        Math.max(width, height) * 0.72,
      )
      bgGrad.addColorStop(0, '#101620')
      bgGrad.addColorStop(1, '#080b10')
      ctx.fillStyle = bgGrad
      ctx.fillRect(0, 0, width, height)

      const stepM = 10
      const halfWm = width / (2 * pose.pxPerM) + stepM
      const halfHm = height / (2 * pose.pxPerM) + stepM
      const minX = Math.floor((pose.camX - halfWm) / stepM) * stepM
      const maxX = Math.ceil((pose.camX + halfWm) / stepM) * stepM
      const minY = Math.floor((pose.camY - halfHm) / stepM) * stepM
      const maxY = Math.ceil((pose.camY + halfHm) / stepM) * stepM

      ctx.lineWidth = 1
      for (let x = minX; x <= maxX; x += stepM) {
        const sx = worldToScreen(x, 0, width, height, pose).x
        ctx.strokeStyle = x % 50 === 0 ? 'rgba(148, 163, 184, 0.11)' : 'rgba(148, 163, 184, 0.045)'
        ctx.beginPath()
        ctx.moveTo(sx, 0)
        ctx.lineTo(sx, height)
        ctx.stroke()
      }
      for (let y = minY; y <= maxY; y += stepM) {
        const sy = worldToScreen(0, y, width, height, pose).y
        ctx.strokeStyle = y % 50 === 0 ? 'rgba(148, 163, 184, 0.11)' : 'rgba(148, 163, 184, 0.045)'
        ctx.beginPath()
        ctx.moveTo(0, sy)
        ctx.lineTo(width, sy)
        ctx.stroke()
      }

      ctx.save()
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.09)'
      ctx.setLineDash([4, 6])
      ctx.lineWidth = 1.25
      ctx.beginPath()
      const ringZones = ZONES.filter((z) => z.id !== 'home')
      ringZones.forEach((z, idx) => {
        const p = worldToScreen(z.xM, z.yM, width, height, pose)
        if (idx === 0) ctx.moveTo(p.x, p.y)
        else ctx.lineTo(p.x, p.y)
      })
      ctx.closePath()
      ctx.stroke()
      ctx.restore()

      const pulse = (nowMs % 2400) / 2400

      for (const zone of ZONES) {
        const center = worldToScreen(zone.xM, zone.yM, width, height, pose)
        const rPx = zone.radiusM * pose.pxPerM
        const inside = activeZoneRef.current === zone.id
        const hovered = hoverZoneRef.current === zone.id

        const condActive =
          (zone.id === 'desert' && settings.heatMultiplier > 1) ||
          (zone.id === 'cobbles' && (overrides.bumpsDeg > 0 || overrides.imuNoiseDeg > 0)) ||
          (zone.id === 'hill' && Math.abs(settings.slopePct) > 0) ||
          (zone.id === 'charger' && settings.chargerA > 0) ||
          (zone.id === 'tunnel' && !board.faults.inRange) ||
          (zone.id === 'jammer' &&
            (board.faults.latencyMs > 0 ||
              board.faults.dropPercent > 0 ||
              board.faults.corruptPercent > 0)) ||
          (zone.id === 'beacon' && board.faults.configWrite !== 'ack')

        ctx.save()
        const fillAlpha = inside || condActive ? 0.2 : hovered ? 0.14 : 0.08
        const g = ctx.createRadialGradient(center.x, center.y, rPx * 0.15, center.x, center.y, rPx)
        g.addColorStop(
          0,
          `${zone.color}${Math.round(fillAlpha * 255)
            .toString(16)
            .padStart(2, '0')}`,
        )
        g.addColorStop(1, `${zone.color}08`)
        ctx.fillStyle = g
        ctx.beginPath()
        ctx.arc(center.x, center.y, rPx, 0, Math.PI * 2)
        ctx.fill()

        ctx.strokeStyle =
          inside || condActive ? zone.color : hovered ? `${zone.color}cc` : `${zone.color}55`
        ctx.lineWidth = inside || condActive ? 2.2 : 1.2
        if (zone.id === 'tunnel') ctx.setLineDash([7, 4])
        else if (zone.id === 'jammer') ctx.setLineDash([3, 5])
        ctx.beginPath()
        ctx.arc(center.x, center.y, rPx, 0, Math.PI * 2)
        ctx.stroke()
        ctx.setLineDash([])

        if (zone.id === 'desert') {
          for (let i = 1; i <= 2; i++) {
            const rr = rPx * (0.35 + ((pulse + i * 0.45) % 1) * 0.6)
            ctx.strokeStyle = `rgba(255, 93, 93, ${(0.35 * (1 - rr / rPx)).toFixed(2)})`
            ctx.lineWidth = 1.2
            ctx.beginPath()
            ctx.arc(center.x, center.y, rr, 0, Math.PI * 2)
            ctx.stroke()
          }
        } else if (zone.id === 'oasis') {
          const rr = rPx * (0.25 + pulse * 0.65)
          ctx.strokeStyle = `rgba(56, 189, 248, ${(0.45 * (1 - pulse)).toFixed(2)})`
          ctx.lineWidth = 1.4
          ctx.beginPath()
          ctx.arc(center.x, center.y, rr, 0, Math.PI * 2)
          ctx.stroke()
        } else if (zone.id === 'hill') {
          ctx.strokeStyle = `${zone.color}88`
          ctx.lineWidth = 1.5
          for (let i = -1; i <= 1; i++) {
            const oy = i * (rPx * 0.28)
            ctx.beginPath()
            ctx.moveTo(center.x - rPx * 0.34, center.y + oy + 5)
            ctx.lineTo(center.x, center.y + oy - 5)
            ctx.lineTo(center.x + rPx * 0.34, center.y + oy + 5)
            ctx.stroke()
          }
        } else if (zone.id === 'cobbles') {
          ctx.fillStyle = `${zone.color}55`
          for (let a = 0; a < 9; a++) {
            const ang = (a / 9) * Math.PI * 2 + 0.3
            const d = rPx * (a % 2 === 0 ? 0.54 : 0.3)
            ctx.beginPath()
            ctx.arc(center.x + Math.cos(ang) * d, center.y + Math.sin(ang) * d, 2.5, 0, Math.PI * 2)
            ctx.fill()
          }
        } else if (zone.id === 'tunnel') {
          ctx.strokeStyle = 'rgba(244, 63, 94, 0.25)'
          ctx.lineWidth = 1.2
          ctx.beginPath()
          ctx.arc(center.x, center.y, rPx * 0.72, 0, Math.PI * 2)
          ctx.clip()
          for (let d = -rPx; d <= rPx; d += 9) {
            ctx.beginPath()
            ctx.moveTo(center.x + d - rPx, center.y - rPx)
            ctx.lineTo(center.x + d + rPx, center.y + rPx)
            ctx.stroke()
          }
        } else if (zone.id === 'charger') {
          ctx.strokeStyle = settings.chargerA > 0 ? '#2dd4bf' : 'rgba(45, 212, 191, 0.55)'
          ctx.lineWidth = 2
          ctx.beginPath()
          ctx.moveTo(center.x + 2, center.y - 11)
          ctx.lineTo(center.x - 5, center.y + 1)
          ctx.lineTo(center.x + 1, center.y + 1)
          ctx.lineTo(center.x - 2, center.y + 11)
          ctx.stroke()
        } else if (zone.id === 'beacon') {
          ctx.strokeStyle = `${zone.color}99`
          ctx.lineWidth = 1.3
          ctx.beginPath()
          for (let s = 0; s < 6; s++) {
            const ang = (s / 6) * Math.PI * 2 - Math.PI / 6
            const px = center.x + Math.cos(ang) * rPx * 0.55
            const py = center.y + Math.sin(ang) * rPx * 0.55
            if (s === 0) ctx.moveTo(px, py)
            else ctx.lineTo(px, py)
          }
          ctx.closePath()
          ctx.stroke()
        } else if (zone.id === 'jammer') {
          const rr = rPx * (0.2 + ((pulse * 1.5) % 1) * 0.7)
          ctx.strokeStyle = `rgba(245, 158, 11, ${(0.5 * (1 - rr / rPx)).toFixed(2)})`
          ctx.setLineDash([4, 4])
          ctx.beginPath()
          ctx.arc(center.x, center.y, rr, 0, Math.PI * 2)
          ctx.stroke()
        }
        ctx.restore()

        ctx.save()
        ctx.textAlign = 'center'
        ctx.font = '700 10px ui-sans-serif, system-ui'
        ctx.fillStyle = inside || condActive ? '#ffffff' : `${zone.color}dd`
        ctx.fillText(zone.label, center.x, center.y - rPx - 6)

        let liveSub = zone.sub
        if (zone.id === 'hill' && settings.slopePct !== 0)
          liveSub = `${settings.slopePct > 0 ? '+' : ''}${settings.slopePct}%`
        if (zone.id === 'desert' && settings.heatMultiplier > 1)
          liveSub = `×${settings.heatMultiplier} · ${settings.ambientC}°C`
        if (zone.id === 'charger' && settings.chargerA > 0) liveSub = `⚡ ${settings.chargerA} A`
        if (zone.id === 'beacon') liveSub = WRITE_MODE_SHORT[board.faults.configWrite]
        if (zone.id === 'tunnel' && !board.faults.inRange) liveSub = 'NO SIGNAL'
        if (zone.id === 'cobbles' && overrides.bumpsDeg > 0) liveSub = `±${overrides.bumpsDeg}°`

        ctx.font = '600 9.5px ui-monospace, monospace'
        ctx.fillStyle = condActive ? zone.color : 'rgba(148, 163, 184, 0.75)'
        ctx.fillText(liveSub, center.x, center.y + rPx + 12)
        ctx.restore()
      }

      if (trail.length > 1) {
        ctx.save()
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        const chunk = 28
        for (let i = 0; i < trail.length - 1; i += chunk) {
          ctx.beginPath()
          const p0 = worldToScreen(trail[i].xM, trail[i].yM, width, height, pose)
          ctx.moveTo(p0.x, p0.y)
          const end = Math.min(i + chunk, trail.length - 1)
          for (let j = i + 1; j <= end; j++) {
            const pj = worldToScreen(trail[j].xM, trail[j].yM, width, height, pose)
            ctx.lineTo(pj.x, pj.y)
          }
          const alpha = 0.1 + (0.72 * i) / trail.length
          ctx.strokeStyle = `rgba(61, 220, 151, ${alpha.toFixed(2)})`
          ctx.lineWidth = 2.6
          ctx.stroke()
        }
        ctx.restore()
      }

      const bScreen = worldToScreen(pose.xM, pose.yM, width, height, pose)
      const hot = ride.mosfetTempC >= 60 || ride.motorTempC >= 80
      if (hot) {
        const hg = ctx.createRadialGradient(bScreen.x, bScreen.y, 8, bScreen.x, bScreen.y, 44)
        hg.addColorStop(0, 'rgba(255, 93, 93, 0.35)')
        hg.addColorStop(1, 'rgba(255, 93, 93, 0)')
        ctx.fillStyle = hg
        ctx.beginPath()
        ctx.arc(bScreen.x, bScreen.y, 44, 0, Math.PI * 2)
        ctx.fill()
      }

      if (settings.chargerA > 0) {
        const dock = worldToScreen(-31, -28, width, height, pose)
        ctx.save()
        ctx.strokeStyle = 'rgba(45, 212, 191, 0.55)'
        ctx.lineWidth = 2
        ctx.setLineDash([6, 6])
        ctx.lineDashOffset = -(nowMs / 24)
        ctx.beginPath()
        ctx.moveTo(dock.x, dock.y)
        ctx.lineTo(bScreen.x, bScreen.y)
        ctx.stroke()
        ctx.restore()
      }

      const rfColor = !board.faults.inRange
        ? 'rgba(244, 63, 94, 0.5)'
        : board.link === 'linked'
          ? 'rgba(61, 220, 151, 0.4)'
          : 'rgba(245, 181, 61, 0.45)'
      const rfRadius = 18 + pulse * 26
      ctx.save()
      ctx.strokeStyle = rfColor
      ctx.lineWidth = 1.4
      if (!board.faults.inRange) ctx.setLineDash([4, 5])
      ctx.beginPath()
      ctx.arc(bScreen.x, bScreen.y, rfRadius, 0, Math.PI * 2)
      ctx.stroke()
      ctx.restore()

      ctx.save()
      ctx.translate(bScreen.x, bScreen.y)
      ctx.rotate((pose.headingDeg * Math.PI) / 180)
      const engaged = isEngaged(ride.state)
      const faulted = isFaultState(ride.state)
      const bodyColor = faulted ? '#ff5d5d' : engaged ? '#3ddc97' : '#f5b53d'

      ctx.fillStyle = 'rgba(0,0,0,0.45)'
      ctx.beginPath()
      ctx.roundRect(-9, -22, 18, 44, 7)
      ctx.fill()

      ctx.fillStyle = bodyColor
      ctx.beginPath()
      ctx.roundRect(-7.5, -21, 15, 42, 6)
      ctx.fill()

      ctx.fillStyle = input.leftPad ? '#ffffff' : 'rgba(10,14,20,0.65)'
      ctx.fillRect(-5.5, -17, 4.5, 9)
      ctx.fillStyle = input.rightPad ? '#ffffff' : 'rgba(10,14,20,0.65)'
      ctx.fillRect(1, -17, 4.5, 9)

      ctx.fillStyle = '#0a0d12'
      ctx.beginPath()
      ctx.roundRect(-5, -6, 10, 14, 3)
      ctx.fill()

      ctx.fillStyle = bodyColor
      ctx.beginPath()
      ctx.moveTo(0, -31)
      ctx.lineTo(-5.5, -24)
      ctx.lineTo(5.5, -24)
      ctx.closePath()
      ctx.fill()
      ctx.restore()

      if (dragModeRef.current?.kind === 'tether') {
        const { originX, originY, curX, curY } = dragModeRef.current.tether
        ctx.save()
        ctx.strokeStyle = 'rgba(61, 220, 151, 0.7)'
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.moveTo(originX, originY)
        ctx.lineTo(curX, curY)
        ctx.stroke()
        ctx.strokeStyle = 'rgba(61, 220, 151, 0.3)'
        ctx.lineWidth = 1.2
        ctx.beginPath()
        ctx.arc(originX, originY, 38, 0, Math.PI * 2)
        ctx.stroke()
        ctx.fillStyle = '#3ddc97'
        ctx.beginPath()
        ctx.arc(curX, curY, 6, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      }

      if (Math.hypot(pose.xM, pose.yM) > 65) {
        const ang = Math.atan2(-pose.xM, -pose.yM)
        ctx.save()
        ctx.translate(width / 2 + Math.sin(ang) * 90, height * 0.49 - Math.cos(ang) * 90)
        ctx.rotate(ang)
        ctx.fillStyle = 'rgba(61, 220, 151, 0.7)'
        ctx.beginPath()
        ctx.moveTo(0, -10)
        ctx.lineTo(-6, 4)
        ctx.lineTo(6, 4)
        ctx.closePath()
        ctx.fill()
        ctx.restore()
      }
    }

    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [ready, send, transitionZone])

  const onCanvasPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0 || !state) return
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const sx = event.clientX - rect.left
    const sy = event.clientY - rect.top
    const bScreen = worldToScreen(
      poseRef.current.xM,
      poseRef.current.yM,
      rect.width,
      rect.height,
      poseRef.current,
    )
    const distToBoard = Math.hypot(sx - bScreen.x, sy - bScreen.y)

    canvas.setPointerCapture(event.pointerId)
    if (distToBoard <= 28) {
      dragModeRef.current = {
        kind: 'board',
        pointerId: event.pointerId,
        moved: false,
        startX: sx,
        startY: sy,
      }
    } else {
      dragModeRef.current = {
        kind: 'tether',
        pointerId: event.pointerId,
        moved: false,
        tether: { originX: sx, originY: sy, curX: sx, curY: sy, throttle: 0, carve: 0 },
      }
    }
  }

  const onCanvasPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const sx = event.clientX - rect.left
    const sy = event.clientY - rect.top
    const drag = dragModeRef.current

    if (!drag) {
      const world = screenToWorld(event.clientX, event.clientY)
      const hit = zoneAt(world.xM, world.yM)
      const hitId = hit?.id ?? null
      if (hitId !== hoverZoneRef.current) setHoverZoneId(hitId)
      return
    }

    if (drag.kind === 'board') {
      if (Math.hypot(sx - drag.startX, sy - drag.startY) > 4) drag.moved = true
      if (!drag.moved) return
      const world = screenToWorld(event.clientX, event.clientY)
      poseRef.current.xM = world.xM
      poseRef.current.yM = world.yM
      const hit = zoneAt(world.xM, world.yM)
      transitionZone(hit?.id ?? null)
      return
    }

    if (drag.kind === 'tether') {
      const dx = sx - drag.tether.originX
      const dy = sy - drag.tether.originY
      if (Math.hypot(dx, dy) > 8) drag.moved = true
      drag.tether.curX = sx
      drag.tether.curY = sy
      if (!drag.moved) return
      const throttle = Math.round(clamp(-dy / 70, -1, 1) * 100) / 100
      const carve = Math.round(clamp(dx / 70, -1, 1) * 100) / 100
      drag.tether.throttle = throttle
      drag.tether.carve = carve
      const now = performance.now()
      if (now - lastTetherSendRef.current >= 40) {
        lastTetherSendRef.current = now
        send({ type: 'input', input: { throttle, carve } })
      }
    }
  }

  const endCanvasDrag = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragModeRef.current
    dragModeRef.current = null
    if (!drag) return

    if (drag.kind === 'tether') {
      if (drag.moved) {
        send({ type: 'input', input: { throttle: 0, carve: 0 } })
      } else {
        const world = screenToWorld(event.clientX, event.clientY)
        const hit = zoneAt(world.xM, world.yM)
        if (hit) {
          setOverlay({ kind: 'zone', tab: hit.tab, zoneId: hit.id })
        } else {
          setOverlay(null)
        }
      }
    } else if (drag.kind === 'board' && !drag.moved) {
      controls.toggleMount()
    }
  }

  if (!state) return <main className="neon-loading">Connecting to virtual board…</main>

  const { ride, board, settings, overrides, input } = state
  const mounted = input.leftPad || input.rightPad
  const engaged = isEngaged(ride.state)
  const faulted = isFaultState(ride.state)
  const activeZone = activeZoneId ? (ZONES.find((z) => z.id === activeZoneId) ?? null) : null

  const toggleWeakCell = (idx: number) => {
    const nextWeak = overrides.weakCell === idx ? null : idx
    send({
      type: 'overrides',
      overrides: {
        weakCell: nextWeak,
        weakCellSagMv: nextWeak != null ? overrides.weakCellSagMv || 180 : 0,
      },
    })
  }

  return (
    <div className="neon-root neon-world-root">
      <canvas
        ref={canvasRef}
        className={`neon-world-canvas ${hoverZoneId ? 'pointer' : ''}`}
        onPointerDown={onCanvasPointerDown}
        onPointerMove={onCanvasPointerMove}
        onPointerUp={endCanvasDrag}
        onPointerCancel={endCanvasDrag}
      />

      <header className="neon-world-top" onMouseDown={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="neon-chip-btn neon-brand-chip"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setOverlay((o) => (o === 'connect' ? null : 'connect'))}
        >
          <span className={`neon-dot ${online ? 'ok' : 'bad'}`} />
          <span className={`neon-dot ${board.attached ? 'ok' : 'muted'}`} />
          <b>{state.hardware.deviceName}</b>
          <em>{board.attached ? (board.platform ?? 'app') : 'connect'}</em>
        </button>

        <button
          type="button"
          className={`neon-chip-btn ${!board.faults.inRange ? 'bad' : board.link === 'linked' ? 'ok' : 'warn'}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setOverlay({ kind: 'zone', tab: 'link', zoneId: 'tunnel' })}
        >
          <span>{!board.faults.inRange ? 'OUT OF RANGE' : board.link.toUpperCase()}</span>
          <em>
            {board.counts.rx}↓ {board.counts.tx}↑
            {board.counts.dropped > 0 ? ` · ${board.counts.dropped}✕` : ''}
          </em>
        </button>

        <div className="neon-world-top-right">
          <button
            type="button"
            className={`neon-chip-btn ${zonesAuto ? 'ok' : ''}`}
            title="Auto-apply zone conditions when riding or dragging into zones"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setZonesAuto((v) => !v)}
          >
            Zones {zonesAuto ? 'AUTO' : 'MANUAL'}
          </button>

          <button
            type="button"
            className={`neon-chip-btn ${ride.mode === 'replay' ? 'violet' : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => send({ type: 'mode', mode: ride.mode === 'live' ? 'replay' : 'live' })}
          >
            {ride.mode === 'live'
              ? 'LIVE'
              : `REPLAY ${(ride.replayPositionMs / 1000).toFixed(0)}/${(ride.replayDurationMs / 1000).toFixed(0)}s`}
          </button>

          <button
            type="button"
            className="neon-chip-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() =>
              setOverlay((o) =>
                typeof o === 'object' && o?.kind === 'zone' ? null : { kind: 'zone', tab: 'power' },
              )
            }
          >
            Tune
          </button>

          <button
            type="button"
            className="neon-chip-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setOverlay((o) => (o === 'scenarios' ? null : 'scenarios'))}
          >
            Scenarios
          </button>

          <button
            type="button"
            className="neon-chip-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setOverlay((o) => (o === 'traffic' ? null : 'traffic'))}
          >
            Traffic
          </button>

          <button
            type="button"
            className="neon-chip-btn warn"
            title="Reset ride, faults and return to Home Pad (R)"
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleReset}
          >
            Reset <kbd>R</kbd>
          </button>
        </div>
      </header>

      <div className="neon-world-hint">
        <span>
          Zone:{' '}
          <b style={{ color: activeZone?.color ?? '#8b97a8' }}>
            {activeZone?.label ?? 'OPEN GROUND'}
          </b>
        </span>
        <span>·</span>
        <span>
          {controls.gamepad
            ? `🎮 ${controls.gamepad}`
            : 'W/S/A/D ride · Drag ground to steer · Drag board into any zone · Click zone to tune'}
        </span>
      </div>

      <section className="neon-world-hud-left" onMouseDown={(e) => e.stopPropagation()}>
        <div className="neon-speed-cluster">
          <div className="neon-big-speed">
            <strong>{Math.abs(ride.speedKmh).toFixed(1)}</strong>
            <span>km/h</span>
          </div>
          <div className="neon-state-col">
            <span className={`neon-state-badge ${faulted ? 'bad' : engaged ? 'ok' : 'warn'}`}>
              {stateLabel(ride.state)}
            </span>
            <span className="neon-sub-stat">
              {ride.odometerKm.toFixed(2)} km · {ride.headingDeg.toFixed(0)}°
            </span>
          </div>
        </div>

        <div className="neon-att-row">
          <MiniAttitude
            pitchDeg={ride.pitchDeg}
            rollDeg={ride.rollDeg}
            speedKmh={ride.speedKmh}
            engaged={engaged}
          />
          <div className="neon-att-nums">
            <button
              type="button"
              className="neon-inline-stat"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setOverlay({ kind: 'zone', tab: 'imu', zoneId: 'hill' })}
            >
              <span>pitch</span>
              <b className={overrides.pitchDeg != null ? 'neon-c-warn' : ''}>
                {ride.pitchDeg > 0 ? '+' : ''}
                {ride.pitchDeg.toFixed(1)}°
              </b>
            </button>
            <button
              type="button"
              className="neon-inline-stat"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setOverlay({ kind: 'zone', tab: 'imu', zoneId: 'cobbles' })}
            >
              <span>roll</span>
              <b className={overrides.rollDeg != null ? 'neon-c-warn' : ''}>
                {ride.rollDeg > 0 ? '+' : ''}
                {ride.rollDeg.toFixed(1)}°
              </b>
            </button>
            <div className="neon-inline-stat">
              <span>pads</span>
              <b>{['off', 'half', 'full'][ride.switchState] ?? ride.switchState}</b>
            </div>
          </div>
        </div>

        <div className="neon-ride-actions">
          <button
            type="button"
            className={`neon-mount-btn ${mounted ? 'on' : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={controls.toggleMount}
          >
            {mounted ? 'Step off' : 'Step on'} <kbd>Space</kbd>
          </button>
          <HeelHoldPad
            side="left"
            active={input.leftPad}
            code="KeyQ"
            hold={controls.hold}
            label="L Heel (Q)"
          />
          <HeelHoldPad
            side="right"
            active={input.rightPad}
            code="KeyE"
            hold={controls.hold}
            label="R Heel (E)"
          />
        </div>
      </section>

      <section className="neon-world-hud-right" onMouseDown={(e) => e.stopPropagation()}>
        <div className="neon-telem-grid">
          <button
            type="button"
            className={`neon-telem-cell ${ride.dutyPct >= 80 ? 'warn' : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setOverlay({ kind: 'zone', tab: 'imu' })}
          >
            <span>duty</span>
            <b>{ride.dutyPct}%</b>
          </button>
          <div className="neon-telem-cell">
            <span>motor A</span>
            <b>{ride.motorCurrentA.toFixed(1)}</b>
          </div>
          <div className="neon-telem-cell">
            <span>batt A</span>
            <b className={ride.batteryCurrentA < 0 ? 'neon-c-cyan' : ''}>
              {ride.batteryCurrentA.toFixed(1)}
            </b>
          </div>
          <button
            type="button"
            className={`neon-telem-cell ${tempTone(ride.mosfetTempC, 60, 75)}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setOverlay({ kind: 'zone', tab: 'thermal', zoneId: 'desert' })}
          >
            <span>ctrl</span>
            <b>{ride.mosfetTempC.toFixed(0)}°C</b>
          </button>
          <button
            type="button"
            className={`neon-telem-cell ${tempTone(ride.motorTempC, 80, 100)}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setOverlay({ kind: 'zone', tab: 'thermal', zoneId: 'desert' })}
          >
            <span>motor</span>
            <b>{ride.motorTempC.toFixed(0)}°C</b>
          </button>
          <button
            type="button"
            className={`neon-telem-cell ${ride.soc < 0.15 ? 'bad' : settings.chargerA > 0 ? 'cyan' : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setOverlay({ kind: 'zone', tab: 'power', zoneId: 'charger' })}
          >
            <span>{settings.chargerA > 0 ? '⚡ SoC' : 'pack'}</span>
            <b>
              {(ride.soc * 100).toFixed(0)}% · {ride.batteryVoltageV.toFixed(1)}V
            </b>
          </button>
        </div>

        <CellBank
          voltages={ride.cellVoltages}
          weakCell={overrides.weakCell}
          bmsEnabled={board.faults.bmsEnabled}
          compact
          onSelectCell={toggleWeakCell}
        />
      </section>

      {overlay === 'connect' && (
        <div className="neon-overlay-anchor top-left">
          <ConnectPopover state={state} online={online} onClose={() => setOverlay(null)} />
        </div>
      )}

      {overlay === 'scenarios' && (
        <div className="neon-overlay-anchor top-right">
          <ScenariosPopover
            state={state}
            onPick={handleScenario}
            onClose={() => setOverlay(null)}
          />
        </div>
      )}

      {overlay === 'traffic' && (
        <div className="neon-overlay-anchor top-right">
          <TrafficPopover state={state} onClose={() => setOverlay(null)} />
        </div>
      )}

      {typeof overlay === 'object' && overlay?.kind === 'zone' && (
        <div className="neon-overlay-anchor top-right">
          <ZoneInspectorPopover
            state={state}
            send={send}
            tab={overlay.tab}
            zoneId={overlay.zoneId}
            beaconMode={beaconMode}
            onChangeBeaconMode={(m) => {
              setBeaconMode(m)
              send({ type: 'faults', faults: { configWrite: m } })
            }}
            onChangeTab={(tab) => setOverlay({ kind: 'zone', tab, zoneId: overlay.zoneId })}
            onWarp={(z) => warpToZone(z, true)}
            onClose={() => setOverlay(null)}
          />
        </div>
      )}
    </div>
  )
}

function ZoneInspectorPopover(props: {
  state: VirtualBoardState
  send: Send
  tab: InspectorTab
  zoneId?: ZoneId
  beaconMode: ConfigWriteMode
  onChangeBeaconMode: (mode: ConfigWriteMode) => void
  onChangeTab: (tab: InspectorTab) => void
  onWarp: (zoneId: ZoneId) => void
  onClose: () => void
}) {
  const zone = props.zoneId ? ZONES.find((z) => z.id === props.zoneId) : null

  return (
    <div className="neon-popover neon-zone-pop" onMouseDown={(e) => e.stopPropagation()}>
      <div className="neon-pop-head">
        <strong>{zone ? zone.label : 'Field Bench'}</strong>
        <div className="neon-pop-head-right">
          {zone && (
            <button
              type="button"
              className="neon-pill-btn active"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => props.onWarp(zone.id)}
            >
              Move board here
            </button>
          )}
          <button type="button" className="neon-icon-x" onClick={props.onClose}>
            ×
          </button>
        </div>
      </div>

      <div className="neon-tab-strip">
        {(['power', 'thermal', 'imu', 'link'] as const).map((t) => (
          <button
            key={t}
            type="button"
            className={`neon-tab-btn ${props.tab === t ? 'active' : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => props.onChangeTab(t)}
          >
            {t}
          </button>
        ))}
      </div>

      {props.tab === 'power' && <PowerControlsBlock state={props.state} send={props.send} />}
      {props.tab === 'thermal' && <ThermalControlsBlock state={props.state} send={props.send} />}
      {props.tab === 'imu' && <ImuControlsBlock state={props.state} send={props.send} />}
      {props.tab === 'link' && (
        <>
          <LinkControlsBlock state={props.state} send={props.send} />
          {props.zoneId === 'beacon' && (
            <div className="neon-beacon-arm">
              <span>Beacon armed mode on entry:</span>
              <b>{props.beaconMode}</b>
              <button
                type="button"
                className="neon-pill-btn"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => props.onChangeBeaconMode(props.state.board.faults.configWrite)}
              >
                Use current
              </button>
            </div>
          )}
        </>
      )}
    </div>
  )
}
