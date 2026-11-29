import { useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'

import type { Faults, TrafficEntry } from '../../board.ts'
import type { ScenarioName, VirtualBoardState } from '../../control.ts'
import { STATE_NAMES, WRITE_MODES, useRideInput, useServer, useTrackCanvas } from '../app.tsx'
import type { Send } from '../app.tsx'
import { clamp, copyAppLink, isPoll, launchApp } from './opus-common.tsx'

type Pt = { x: number; y: number }

const W = 600
const H = 540
const ROAD: Pt = { x: 300, y: 420 }
const SCALE = 1.3
const TIRE_R = 26
const HUB: Pt = { x: 300, y: ROAD.y - TIRE_R * SCALE }
const RANGE_R = 400
const SUN_X = 36
const SUN_TOP = 40
const SUN_SPAN = 200
const LAMP_HOME: Pt = { x: 190, y: 170 }
const MAGNET_HOME: Pt = { x: 576, y: 498 }
const PHONE_HOME: Pt = { x: 96, y: 250 }
const BRICK: Pt = { x: 40, y: 446 }
const FRONT: Pt = { x: 528, y: 286 }
const TRAY_Y = 496

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y)

function rotate(p: Pt, deg: number, c: Pt): Pt {
  const rad = (deg * Math.PI) / 180
  const dx = p.x - c.x
  const dy = p.y - c.y
  return {
    x: c.x + dx * Math.cos(rad) - dy * Math.sin(rad),
    y: c.y + dx * Math.sin(rad) + dy * Math.cos(rad),
  }
}

const slopeDeg = (slopePct: number) => (Math.atan2(-5 * slopePct, 280) * 180) / Math.PI

function deckPoint(local: Pt, pitchDeg: number, slopePct: number): Pt {
  const scaled = rotate({ x: local.x * SCALE, y: local.y * SCALE }, -pitchDeg, { x: 0, y: 0 })
  return rotate({ x: HUB.x + scaled.x, y: HUB.y + scaled.y }, slopeDeg(slopePct), ROAD)
}

function along(from: Pt, toward: Pt, distance: number): Pt {
  const d = Math.max(1, dist(from, toward))
  return {
    x: from.x + ((toward.x - from.x) / d) * distance,
    y: from.y + ((toward.y - from.y) / d) * distance,
  }
}

function segmentDistance(p: Pt, a: Pt, b: Pt): number {
  const lengthSq = (b.x - a.x) ** 2 + (b.y - a.y) ** 2
  const t = clamp(
    ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / Math.max(1, lengthSq),
    0,
    1,
  )
  return dist(p, { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) })
}

const lerp = (a: Pt, b: Pt, t: number): Pt => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
})

const heatFromDistance = (d: number) => clamp(Math.round(50 ** clamp((300 - d) / 240, 0, 1)), 1, 50)
const distanceFromHeat = (heat: number) => 300 - (240 * Math.log(Math.max(1, heat))) / Math.log(50)
const noiseFromDistance = (d: number) => Math.round(clamp((200 - d) / 170, 0, 1) * 50) / 10
const distanceFromNoise = (noise: number) => 200 - (clamp(noise, 0, 5) / 5) * 170
const ambientFromY = (y: number) =>
  Math.round(45 - ((clamp(y, SUN_TOP, SUN_TOP + SUN_SPAN) - SUN_TOP) / SUN_SPAN) * 55)
const yFromAmbient = (c: number) => SUN_TOP + ((45 - clamp(c, -10, 45)) / 55) * SUN_SPAN

function heatColor(value: number, warn: number, bad: number): string {
  if (value >= bad) return '#ff5d5d'
  if (value >= warn) return '#f5b53d'
  const t = clamp((value - 20) / (warn - 20), 0, 1)
  const mix = (a: number, b: number) => Math.round(a + (b - a) * t)
  return `rgb(${mix(70, 245)}, ${mix(110, 181)}, ${mix(140, 61)})`
}

type TokenKey = 'latencyMs' | 'dropPercent' | 'corruptPercent' | 'jitterMs' | 'fragmentBytes'
const TOKENS: Array<{
  key: TokenKey
  icon: string
  label: string
  unit: string
  at: number
  presets: number[]
  step: number
  max: number
}> = [
  {
    key: 'latencyMs',
    icon: '🐢',
    label: 'latency',
    unit: ' ms',
    at: 0.16,
    presets: [80, 300, 1000],
    step: 10,
    max: 5000,
  },
  {
    key: 'dropPercent',
    icon: '🌧',
    label: 'lost',
    unit: '%',
    at: 0.3,
    presets: [10, 25, 50, 100],
    step: 1,
    max: 100,
  },
  {
    key: 'corruptPercent',
    icon: '⚡',
    label: 'bad crc',
    unit: '%',
    at: 0.44,
    presets: [3, 10, 30, 100],
    step: 1,
    max: 100,
  },
  {
    key: 'jitterMs',
    icon: '〰',
    label: 'jitter',
    unit: ' ms',
    at: 0.58,
    presets: [150, 400, 1000],
    step: 10,
    max: 5000,
  },
  {
    key: 'fragmentBytes',
    icon: '⋯',
    label: 'chunks',
    unit: ' B',
    at: 0.72,
    presets: [20, 8, 64],
    step: 1,
    max: 512,
  },
]

type CarryKind = 'rock' | 'flame' | 'ice' | 'fault' | TokenKey
type Carry = { kind: CarryKind; at: Pt }

const TRAY: Array<{ kind: CarryKind; icon: string; label: string; x: number }> = [
  { kind: 'rock', icon: '🪨', label: 'bumps', x: 150 },
  { kind: 'flame', icon: '🔥', label: '+10 °C', x: 196 },
  { kind: 'ice', icon: '🧊', label: 'cool', x: 242 },
  { kind: 'fault', icon: '⚠️', label: 'fault', x: 288 },
  { kind: 'dropPercent', icon: '🌧', label: 'lose', x: 340 },
  { kind: 'corruptPercent', icon: '⚡', label: 'crc', x: 386 },
  { kind: 'jitterMs', icon: '〰', label: 'jitter', x: 432 },
  { kind: 'fragmentBytes', icon: '⋯', label: 'chunk', x: 478 },
  { kind: 'latencyMs', icon: '🐢', label: 'latency', x: 524 },
]

type Packet = {
  id: number
  dir: 'rx' | 'tx'
  born: number
  command: string
  note?: string
  frags: number
  travelMs: number
}

type DragHandlers = {
  move?: (p: Pt, start: Pt, event: PointerEvent) => void
  end?: (p: Pt, moved: boolean, event: PointerEvent) => void
}

function trafficKey(entry: TrafficEntry): string {
  return `${entry.atMs}|${entry.direction}|${entry.command}|${entry.bytes}|${entry.note ?? ''}`
}

function freshTraffic(previous: TrafficEntry[], next: TrafficEntry[]): TrafficEntry[] {
  const last = previous.at(-1)
  if (!last) return []
  const key = trafficKey(last)
  for (let i = next.length - 1; i >= 0; i--)
    if (trafficKey(next[i]) === key) return next.slice(i + 1)
  return next.slice(-10)
}

const escapeText = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

export function ToyVariant() {
  const { state, online, send } = useServer()
  const controls = useRideInput(send, state)
  if (!state) return <div className="opus-loading">warming up the toy box…</div>
  return <Toy state={state} online={online} send={send} controls={controls} />
}

function Toy(props: {
  state: VirtualBoardState
  online: boolean
  send: Send
  controls: ReturnType<typeof useRideInput>
}) {
  const { state, send, controls } = props
  const { ride, settings, overrides, board, input } = state
  const f = board.faults
  const svg = useRef<SVGSVGElement>(null)
  const [carry, setCarry] = useState<Carry | null>(null)
  const [held, setHeld] = useState<{
    kind: 'lamp' | 'magnet' | 'phone' | 'sun' | 'plug' | 'slope'
    at: Pt
  } | null>(null)
  const [freeLamp, setFreeLamp] = useState<Pt | null>(null)
  const [freeMagnet, setFreeMagnet] = useState<Pt | null>(null)
  const [freePhone, setFreePhone] = useState<Pt | null>(null)
  const [brickAmps, setBrickAmps] = useState(4)
  const [lean, setLean] = useState(0)
  const [snip, setSnip] = useState<Pt | null>(null)
  const [splash, setSplash] = useState<Pt | null>(null)
  const [phoneMenu, setPhoneMenu] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [tape, setTape] = useState(false)
  const [showPolls, setShowPolls] = useState(false)
  const [legend, setLegend] = useState(false)
  const [faultEdit, setFaultEdit] = useState(false)

  const mounted = input.leftPad || input.rightPad
  const pitchView = clamp(ride.pitchDeg, -45, 45)
  const rollView = clamp(ride.rollDeg, -80, 80)
  const slope = slopeDeg(settings.slopePct)
  const controller = deckPoint({ x: 72, y: 12 }, pitchView, settings.slopePct)
  const batteryBox = deckPoint({ x: -72, y: 12 }, pitchView, settings.slopePct)
  const port = deckPoint({ x: -106, y: 12 }, pitchView, settings.slopePct)
  const antenna = deckPoint({ x: 104, y: -30 }, pitchView, settings.slopePct)
  const nose = deckPoint({ x: 124, y: 0 }, pitchView, settings.slopePct)
  const hub = rotate(HUB, slope, ROAD)

  const lampAt =
    held?.kind === 'lamp'
      ? held.at
      : freeLamp && heatFromDistance(dist(freeLamp, hub)) === settings.heatMultiplier
        ? freeLamp
        : along(hub, LAMP_HOME, distanceFromHeat(settings.heatMultiplier))
  const magnetAt =
    held?.kind === 'magnet'
      ? held.at
      : freeMagnet && noiseFromDistance(dist(freeMagnet, controller)) === overrides.imuNoiseDeg
        ? freeMagnet
        : overrides.imuNoiseDeg > 0
          ? along(controller, MAGNET_HOME, distanceFromNoise(overrides.imuNoiseDeg))
          : MAGNET_HOME
  const phoneImplied = (p: Pt) => {
    const d = dist(p, antenna)
    return d > RANGE_R ? !f.inRange : f.inRange
  }
  const phoneAt =
    held?.kind === 'phone'
      ? held.at
      : freePhone && phoneImplied(freePhone)
        ? freePhone
        : f.inRange
          ? PHONE_HOME
          : along(antenna, PHONE_HOME, RANGE_R + 40)
  const sunY =
    held?.kind === 'sun'
      ? clamp(held.at.y, SUN_TOP, SUN_TOP + SUN_SPAN)
      : yFromAmbient(settings.ambientC)
  const plugged = settings.chargerA > 0
  const plugAt =
    held?.kind === 'plug' ? held.at : plugged ? port : { x: BRICK.x + 44, y: BRICK.y + 4 }
  const slopeHandle = held?.kind === 'slope' ? held.at : rotate({ x: 580, y: ROAD.y }, slope, ROAD)
  const shownAmps = plugged ? settings.chargerA : brickAmps

  const linkTo = antenna
  const linkFrom = { x: phoneAt.x + 14, y: phoneAt.y - 6 }

  const latest = useRef({ ride, f, linkFrom, linkTo, showPolls })
  latest.current = { ride, f, linkFrom, linkTo, showPolls }
  const spokes = useRef<SVGGElement>(null)
  const roadDash = useRef<SVGLineElement>(null)
  const rocks = useRef<SVGGElement>(null)
  const packetLayer = useRef<SVGGElement>(null)
  const packets = useRef<Packet[]>([])
  const packetId = useRef(0)
  const previousTraffic = useRef<TrafficEntry[]>(board.traffic)
  const wheelHandlers = useRef<Record<string, (by: number) => void>>({})

  useEffect(() => {
    const fresh = freshTraffic(previousTraffic.current, board.traffic)
    previousTraffic.current = board.traffic
    const now = performance.now()
    for (const entry of fresh) {
      const frags =
        entry.direction === 'tx' && f.fragmentBytes > 0 && entry.bytes > 0
          ? Math.min(6, Math.ceil(entry.bytes / f.fragmentBytes))
          : 1
      packets.current.push({
        id: packetId.current++,
        dir: entry.direction,
        born: now,
        command: entry.command,
        note: entry.note,
        frags,
        travelMs: 500 + f.latencyMs + Math.random() * f.jitterMs,
      })
    }
    if (packets.current.length > 80) packets.current.splice(0, packets.current.length - 80)
  }, [board.traffic, f.fragmentBytes, f.latencyMs, f.jitterMs])

  useEffect(() => {
    let frame = 0
    let angleDeg = 0
    let roadOffset = 0
    let lastMs = performance.now()
    const loop = (nowMs: number) => {
      frame = requestAnimationFrame(loop)
      const dtS = Math.min(0.1, (nowMs - lastMs) / 1000)
      lastMs = nowMs
      const { ride: r, linkFrom: a, linkTo: b, showPolls: polls } = latest.current
      const speedMps = r.speedKmh / 3.6
      angleDeg = (angleDeg + (speedMps * dtS * 180) / (Math.PI * 0.14)) % 360
      roadOffset = (roadOffset + speedMps * dtS * 52) % 70
      spokes.current?.setAttribute('transform', `rotate(${angleDeg.toFixed(1)})`)
      roadDash.current?.setAttribute('stroke-dashoffset', roadOffset.toFixed(1))
      rocks.current?.setAttribute('transform', `translate(${(-roadOffset).toFixed(1)} 0)`)
      const parts: string[] = []
      packets.current = packets.current.filter(
        (packet) => nowMs - packet.born < packet.travelMs + 900,
      )
      for (const packet of packets.current) {
        const t = (nowMs - packet.born) / packet.travelMs
        const poll = isPoll(packet.command)
        if (packet.command === 'LINK') {
          const rise = (nowMs - packet.born) / 1400
          if (rise > 1) continue
          parts.push(
            `<text x="${b.x + 10}" y="${(b.y - 24 - rise * 40).toFixed(1)}" class="opus-t-linknote" opacity="${(1 - rise).toFixed(2)}">${escapeText(packet.note ?? '')}</text>`,
          )
          continue
        }
        if (poll && !polls && t > 1) continue
        const dropped = packet.note === 'dropped'
        const bad = packet.note === 'bad crc'
        for (let i = 0; i < packet.frags; i++) {
          const ti = t - i * 0.04
          if (ti < 0) continue
          if (!dropped && ti > 1) continue
          const progress = dropped ? Math.min(ti, 0.5) : ti
          const from = packet.dir === 'rx' ? a : b
          const to = packet.dir === 'rx' ? b : a
          const p = lerp(from, to, progress)
          const fall = dropped && ti > 0.5 ? (ti - 0.5) * 260 : 0
          const opacity = dropped ? clamp(1.4 - ti, 0, 1) : 1
          const cls = `opus-t-packet ${packet.dir} ${bad ? 'bad' : ''} ${dropped ? 'dropped' : ''} ${poll ? 'poll' : ''}`
          parts.push(
            `<circle cx="${p.x.toFixed(1)}" cy="${(p.y + fall).toFixed(1)}" r="${poll ? 2.2 : packet.frags > 1 ? 2.6 : 4}" class="${cls}" opacity="${opacity.toFixed(2)}"/>`,
          )
          if (!poll && i === 0 && ti <= 1)
            parts.push(
              `<text x="${(p.x + 6).toFixed(1)}" y="${(p.y - 6 + fall).toFixed(1)}" class="opus-t-packet-label" opacity="${opacity.toFixed(2)}">${escapeText(packet.command)}${packet.note ? ` · ${escapeText(packet.note)}` : ''}</text>`,
            )
        }
      }
      if (packetLayer.current) packetLayer.current.innerHTML = parts.join('')
    }
    frame = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(frame)
  }, [])

  useEffect(() => {
    const element = svg.current
    if (!element) return
    const wheel = (event: WheelEvent) => {
      const target = (event.target as Element).closest('[data-wheel]')
      if (!target) return
      event.preventDefault()
      wheelHandlers.current[target.getAttribute('data-wheel') ?? '']?.(event.deltaY < 0 ? 1 : -1)
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  }, [])

  const toSvg = (event: { clientX: number; clientY: number }): Pt => {
    const matrix = svg.current?.getScreenCTM()
    if (!matrix) return { x: 0, y: 0 }
    const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
    return { x: p.x, y: p.y }
  }

  const drag = (event: ReactPointerEvent, handlers: DragHandlers) => {
    event.preventDefault()
    event.stopPropagation()
    const start = toSvg(event)
    let moved = false
    const move = (e: PointerEvent) => {
      const p = toSvg(e)
      if (!moved && dist(p, start) > 4) moved = true
      if (moved) handlers.move?.(p, start, e)
    }
    const up = (e: PointerEvent) => {
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', up)
      removeEventListener('pointercancel', up)
      handlers.end?.(toSvg(e), moved, e)
    }
    addEventListener('pointermove', move)
    addEventListener('pointerup', up)
    addEventListener('pointercancel', up)
  }

  const setFaults = (faults: Partial<Faults>) => send({ type: 'faults', faults })

  const dropCarry = (kind: CarryKind, p: Pt) => {
    if (kind === 'rock') {
      if (p.y > 360 && p.y < 480)
        send({ type: 'overrides', overrides: { bumpsDeg: clamp(overrides.bumpsDeg + 1.5, 0, 15) } })
      return
    }
    if (kind === 'flame') {
      if (dist(p, hub) < 48)
        send({
          type: 'overrides',
          overrides: { motorTempOffsetC: clamp(overrides.motorTempOffsetC + 10, 0, 80) },
        })
      else if (dist(p, controller) < 44)
        send({
          type: 'overrides',
          overrides: { mosfetTempOffsetC: clamp(overrides.mosfetTempOffsetC + 10, 0, 80) },
        })
      return
    }
    if (kind === 'ice') {
      if (dist(p, hub) < 170) {
        send({ type: 'cool-down' })
        setSplash(p)
        setTimeout(() => setSplash(null), 900)
      }
      return
    }
    if (kind === 'fault') {
      if (dist(p, controller) < 60)
        send({ type: 'overrides', overrides: { faultCode: overrides.faultCode ?? 1 } })
      return
    }
    const token = TOKENS.find((candidate) => candidate.key === kind)
    if (token && segmentDistance(p, linkFrom, linkTo) < 40)
      setFaults({ [token.key]: f[token.key] || token.presets[0] })
  }

  const pick = (kind: CarryKind) => (event: ReactPointerEvent) => {
    setCarry({ kind, at: toSvg(event) })
    drag(event, {
      move: (p) => setCarry({ kind, at: p }),
      end: (p) => {
        setCarry(null)
        dropCarry(kind, p)
      },
    })
  }

  const grabPitch = (event: ReactPointerEvent) => {
    const start = toSvg(event)
    const startAngle = Math.atan2(start.y - hub.y, start.x - hub.x)
    const startPitch = ride.pitchDeg
    drag(event, {
      move: (p) => {
        const angle = Math.atan2(p.y - hub.y, p.x - hub.x)
        let delta = ((angle - startAngle) * 180) / Math.PI
        delta = ((delta + 540) % 360) - 180
        send({
          type: 'overrides',
          overrides: { pitchDeg: Math.round(clamp(startPitch - delta, -90, 90) * 10) / 10 },
        })
      },
      end: (_p, moved, e) => {
        if (moved && !e.shiftKey) send({ type: 'overrides', overrides: { pitchDeg: null } })
      },
    })
  }

  const grabRoll = (event: ReactPointerEvent) => {
    drag(event, {
      move: (p) => {
        const deg = (Math.atan2(p.x - FRONT.x, FRONT.y - p.y) * 180) / Math.PI
        send({
          type: 'overrides',
          overrides: { rollDeg: Math.round(clamp(deg, -90, 90) * 10) / 10 },
        })
      },
      end: (_p, moved, e) => {
        if (moved && !e.shiftKey) send({ type: 'overrides', overrides: { rollDeg: null } })
      },
    })
  }

  const grabRider = (event: ReactPointerEvent) => {
    drag(event, {
      move: (p, start) => {
        const throttle = Math.round(clamp((p.x - start.x) / 70, -1, 1) * 100) / 100
        setLean(throttle)
        send({ type: 'input', input: { throttle } })
      },
      end: (_p, moved) => {
        setLean(0)
        if (moved) send({ type: 'input', input: { throttle: 0 } })
        else controls.toggleMount()
      },
    })
  }

  const holdHeel = (code: 'KeyQ' | 'KeyE') => (event: ReactPointerEvent) => {
    event.stopPropagation()
    event.preventDefault()
    controls.hold(code, true)
    const up = () => {
      controls.hold(code, false)
      removeEventListener('pointerup', up)
      removeEventListener('pointercancel', up)
    }
    addEventListener('pointerup', up)
    addEventListener('pointercancel', up)
  }

  const grabFree = (kind: 'lamp' | 'magnet' | 'phone') => (event: ReactPointerEvent) => {
    const origin = kind === 'lamp' ? lampAt : kind === 'magnet' ? magnetAt : phoneAt
    const start = toSvg(event)
    const at = (p: Pt) => ({
      x: clamp(origin.x + p.x - start.x, 10, W - 10),
      y: clamp(origin.y + p.y - start.y, 10, H - 10),
    })
    drag(event, {
      move: (p) => {
        const next = at(p)
        setHeld({ kind, at: next })
        if (kind === 'lamp')
          send({
            type: 'settings',
            settings: { heatMultiplier: heatFromDistance(dist(next, hub)) },
          })
        if (kind === 'magnet')
          send({
            type: 'overrides',
            overrides: { imuNoiseDeg: noiseFromDistance(dist(next, controller)) },
          })
        if (kind === 'phone') {
          const d = dist(next, antenna)
          if (d > RANGE_R && f.inRange) setFaults({ inRange: false })
          if (d <= RANGE_R && !f.inRange) setFaults({ inRange: true })
        }
      },
      end: (p, moved) => {
        setHeld(null)
        if (!moved) {
          if (kind === 'phone') setPhoneMenu((open) => !open)
          return
        }
        const next = at(p)
        if (kind === 'lamp') setFreeLamp(next)
        if (kind === 'magnet') setFreeMagnet(next)
        if (kind === 'phone') setFreePhone(next)
      },
    })
  }

  const grabSun = (event: ReactPointerEvent) =>
    drag(event, {
      move: (p) => {
        setHeld({ kind: 'sun', at: { x: SUN_X, y: p.y } })
        send({ type: 'settings', settings: { ambientC: ambientFromY(p.y) } })
      },
      end: () => setHeld(null),
    })

  const grabSlope = (event: ReactPointerEvent) =>
    drag(event, {
      move: (p) => {
        const x = Math.max(ROAD.x + 40, p.x)
        const pct = clamp(Math.round((-(p.y - ROAD.y) / (x - ROAD.x)) * 56), -20, 20)
        setHeld({ kind: 'slope', at: rotate({ x: 580, y: ROAD.y }, slopeDeg(pct), ROAD) })
        send({ type: 'settings', settings: { slopePct: pct } })
      },
      end: () => setHeld(null),
    })

  const grabPlug = (event: ReactPointerEvent) =>
    drag(event, {
      move: (p) => setHeld({ kind: 'plug', at: p }),
      end: (p) => {
        setHeld(null)
        if (dist(p, port) < 40) send({ type: 'settings', settings: { chargerA: brickAmps } })
        else send({ type: 'settings', settings: { chargerA: 0 } })
      },
    })

  const cut = (event: ReactPointerEvent) => {
    event.stopPropagation()
    const p = toSvg(event)
    send({ type: 'drop-link' })
    setSnip(p)
    setTimeout(() => setSnip(null), 700)
  }

  const cycleToken = (token: (typeof TOKENS)[number]) => {
    const value = f[token.key]
    const index = token.presets.indexOf(value)
    setFaults({
      [token.key]:
        index === -1 || index === token.presets.length - 1 ? 0 : token.presets[index + 1],
    })
  }

  const grabToken = (token: (typeof TOKENS)[number]) => (event: ReactPointerEvent) =>
    drag(event, {
      move: (p) => setCarry({ kind: token.key, at: p }),
      end: (p, moved) => {
        setCarry(null)
        if (!moved) cycleToken(token)
        else if (segmentDistance(p, linkFrom, linkTo) > 40) setFaults({ [token.key]: 0 })
      },
    })

  wheelHandlers.current = {
    brick: (by) => {
      const next = clamp(shownAmps + by * 0.5, 0.5, 10)
      setBrickAmps(next)
      if (plugged) send({ type: 'settings', settings: { chargerA: next } })
    },
    rider: (by) =>
      send({ type: 'settings', settings: { riderKg: clamp(settings.riderKg + by, 40, 140) } }),
    refuse: (by) => setFaults({ refuseConnects: clamp(f.refuseConnects + by, 0, 20) }),
    handshake: (by) =>
      setFaults({ handshakeDelayMs: clamp(f.handshakeDelayMs + by * 250, 0, 20000) }),
    fault: (by) =>
      send({
        type: 'overrides',
        overrides: { faultCode: clamp((overrides.faultCode ?? 0) + by, 0, 255) },
      }),
    ...Object.fromEntries(
      TOKENS.map((token) => [
        token.key,
        (by: number) =>
          setFaults({ [token.key]: clamp(f[token.key] + by * token.step, 0, token.max) }),
      ]),
    ),
  }

  const skyHeat = clamp((settings.ambientC + 10) / 55, 0, 1)
  const engaged = ride.state === 1 || ride.state === 2
  const kg = settings.riderKg
  const belly = 6 + ((kg - 40) / 100) * 16
  const leanX = lean * 18 + clamp(ride.speedKmh / 3, -6, 10)
  const jitterAmp = clamp(f.jitterMs / 1000, 0, 1) * 12
  const linkPath = (() => {
    if (jitterAmp < 0.5) return `M ${linkFrom.x} ${linkFrom.y} L ${linkTo.x} ${linkTo.y}`
    const steps = 30
    const nx = -(linkTo.y - linkFrom.y) / Math.max(1, dist(linkFrom, linkTo))
    const ny = (linkTo.x - linkFrom.x) / Math.max(1, dist(linkFrom, linkTo))
    const pts: string[] = []
    for (let i = 0; i <= steps; i++) {
      const p = lerp(linkFrom, linkTo, i / steps)
      const w = Math.sin(i * 1.7 + Date.now() / 120) * jitterAmp
      pts.push(`${(p.x + nx * w).toFixed(1)} ${(p.y + ny * w).toFixed(1)}`)
    }
    return `M ${pts.join(' L ')}`
  })()
  const rockCount = Math.round(overrides.bumpsDeg / 1.5)
  const ctrlColor = heatColor(ride.mosfetTempC, 60, 75)
  const motorColor = heatColor(ride.motorTempC, 80, 100)
  const cellsMin = Math.min(...ride.cellVoltages)
  const cellsMax = Math.max(...ride.cellVoltages)
  const traffic = board.traffic
    .filter((entry) => showPolls || !isPoll(entry.command) || entry.note)
    .slice(tape ? -40 : -4)
    .reverse()

  return (
    <div className="opus-toy">
      <header className="opus-t-head">
        <b>Virtual Board</b>
        <span className={`opus-t-chip ${props.online ? 'ok' : 'bad'}`}>
          server {props.online ? 'up' : 'down'}
        </span>
        <span className={`opus-t-chip ${board.attached ? 'ok' : ''}`}>
          {board.attached ? `app ${board.platform ?? ''}` : 'no app — tap the phone'}
        </span>
        <span className="opus-t-id">
          {state.hardware.deviceName} · {state.hardware.firmware ?? 'no fw'} ·{' '}
          {state.hardware.refloatVersion ?? ''} ·{' '}
          {state.hardware.transport === 'direct' ? 'direct' : `CAN ${state.hardware.transport}`}
          {controls.gamepad ? ` · 🎮 ${controls.gamepad.slice(0, 20)}` : ''}
        </span>
        <span className="opus-t-head-actions">
          <button
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => send({ type: 'mode', mode: ride.mode === 'live' ? 'replay' : 'live' })}
          >
            {ride.mode === 'live'
              ? '● live'
              : `▶ replay ${(ride.replayPositionMs / 1000).toFixed(0)}/${(ride.replayDurationMs / 1000).toFixed(0)}s`}
          </button>
          <button
            onMouseDown={(e) => e.preventDefault()}
            onClick={controls.reset}
            title="Reset everything (R)"
          >
            ↺ reset
          </button>
          <button
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setLegend((open) => !open)}
          >
            ? gestures
          </button>
        </span>
      </header>

      <div className="opus-t-stage">
        <svg
          ref={svg}
          viewBox={`0 0 ${W} ${H}`}
          className="opus-t-svg"
          onPointerDown={() => setPhoneMenu(false)}
        >
          <defs>
            <linearGradient id="opus-sky" x1="0" y1="0" x2="0" y2="1">
              <stop
                offset="0"
                stopColor={`rgb(${Math.round(20 + skyHeat * 60)}, ${Math.round(34 + skyHeat * 20)}, ${Math.round(60 - skyHeat * 30)})`}
              />
              <stop offset="1" stopColor="#12151a" />
            </linearGradient>
            <radialGradient id="opus-glow">
              <stop offset="0" stopColor="#ffd27a" stopOpacity="0.9" />
              <stop offset="1" stopColor="#ffd27a" stopOpacity="0" />
            </radialGradient>
            <filter id="opus-blur">
              <feGaussianBlur stdDeviation="6" />
            </filter>
          </defs>
          <rect width={W} height={H} fill="url(#opus-sky)" />
          <circle
            cx={antenna.x}
            cy={antenna.y}
            r={RANGE_R}
            className={`opus-t-range ${f.inRange ? '' : 'out'}`}
          />
          <text x={antenna.x} y={antenna.y - RANGE_R + 14} className="opus-t-range-label">
            radio range
          </text>

          <g className="opus-t-sun" onPointerDown={grabSun}>
            <line
              x1={SUN_X}
              y1={SUN_TOP}
              x2={SUN_X}
              y2={SUN_TOP + SUN_SPAN}
              className="opus-t-track"
            />
            <circle cx={SUN_X} cy={sunY} r={13 + skyHeat * 6} className="opus-t-sunball" />
            <text x={SUN_X} y={sunY + 4} className="opus-t-sun-text">
              {settings.ambientC}°
            </text>
            <title>Drag the sun: ambient temperature</title>
          </g>

          <g className="opus-t-hud">
            <text x={300} y={46} className="opus-t-speed">
              {Math.abs(ride.speedKmh).toFixed(1)}
              <tspan className="opus-t-unit"> km/h</tspan>
            </text>
            <text
              x={300}
              y={70}
              className={`opus-t-state ${engaged ? 'ok' : ride.state >= 6 ? 'bad' : 'warn'}`}
            >
              {STATE_NAMES[ride.state] ?? ride.state} · pads {input.leftPad ? '●' : '○'}
              {input.rightPad ? '●' : '○'} {['off', 'half', 'full'][ride.switchState]}
            </text>
            <text x={300} y={90} className={`opus-t-sub ${ride.dutyPct >= 80 ? 'warn' : ''}`}>
              duty {ride.dutyPct}% · motor {ride.motorCurrentA.toFixed(1)} A · battery{' '}
              {ride.batteryCurrentA.toFixed(1)} A
            </text>
            <text x={300} y={106} className="opus-t-sub">
              {ride.batteryVoltageV.toFixed(1)} V · {(ride.soc * 100).toFixed(1)}% ·{' '}
              {ride.odometerKm.toFixed(2)} km · hdg {ride.headingDeg.toFixed(0)}°
            </text>
          </g>

          <g className="opus-t-lamp">
            <line x1={lampAt.x} y1={0} x2={lampAt.x} y2={lampAt.y - 14} className="opus-t-cord" />
            {settings.heatMultiplier > 1 ? (
              <path
                d={`M ${lampAt.x - 10} ${lampAt.y} L ${hub.x - 30} ${hub.y} L ${hub.x + 30} ${hub.y} L ${lampAt.x + 10} ${lampAt.y} Z`}
                className="opus-t-beam"
                opacity={clamp(settings.heatMultiplier / 50, 0.08, 0.6)}
              />
            ) : null}
            <g onPointerDown={grabFree('lamp')} className="opus-t-grab">
              <path
                d={`M ${lampAt.x - 16} ${lampAt.y + 4} L ${lampAt.x - 8} ${lampAt.y - 14} L ${lampAt.x + 8} ${lampAt.y - 14} L ${lampAt.x + 16} ${lampAt.y + 4} Z`}
                className="opus-t-lamp-shade"
              />
              <circle
                cx={lampAt.x}
                cy={lampAt.y + 4}
                r={settings.heatMultiplier > 1 ? 6 : 4}
                className={settings.heatMultiplier > 1 ? 'opus-t-bulb on' : 'opus-t-bulb'}
              />
              <text x={lampAt.x} y={lampAt.y - 20} className="opus-t-tag">
                heat ×{settings.heatMultiplier}
              </text>
              <title>Heat lamp: drag it toward the motor to heat faster</title>
            </g>
          </g>

          <path d={linkPath} className={`opus-t-link ${board.link}`} />
          <path
            d={`M ${linkFrom.x} ${linkFrom.y} L ${linkTo.x} ${linkTo.y}`}
            className="opus-t-link-hit"
            onPointerDown={cut}
          >
            <title>Click the radio path to snip it (drop link, L)</title>
          </path>
          {TOKENS.filter((token) => f[token.key] > 0 && carry?.kind !== token.key).map((token) => {
            const p = lerp(linkFrom, linkTo, token.at)
            return (
              <g
                key={token.key}
                className="opus-t-token"
                data-wheel={token.key}
                onPointerDown={grabToken(token)}
              >
                <circle cx={p.x} cy={p.y} r={15} />
                <text x={p.x} y={p.y + 5} className="opus-t-emoji">
                  {token.icon}
                </text>
                <text x={p.x} y={p.y + 28} className="opus-t-tag">
                  {f[token.key]}
                  {token.unit} {token.label}
                </text>
                <title>Scroll to adjust, click to cycle presets, drag off the path to remove</title>
              </g>
            )
          })}
          <g ref={packetLayer} className="opus-t-packets" />

          <g className="opus-t-phone" onPointerDown={grabFree('phone')}>
            <rect
              x={phoneAt.x - 14}
              y={phoneAt.y - 26}
              width={28}
              height={50}
              rx={5}
              className={`opus-t-phone-body ${board.attached ? board.link : 'none'}`}
            />
            <rect
              x={phoneAt.x - 10}
              y={phoneAt.y - 21}
              width={20}
              height={36}
              rx={2}
              className={`opus-t-phone-screen ${board.attached ? board.link : 'none'}`}
            />
            <text x={phoneAt.x} y={phoneAt.y + 2} className="opus-t-phone-text">
              {board.attached ? (board.platform ?? 'app').slice(0, 3) : '—'}
            </text>
            <text x={phoneAt.x} y={phoneAt.y + 40} className="opus-t-tag">
              {f.inRange ? board.link : 'out of range'}
            </text>
            <text x={phoneAt.x} y={phoneAt.y + 53} className="opus-t-tag dim">
              rx {board.counts.rx} · tx {board.counts.tx} · ✗{board.counts.dropped} · ⚡
              {board.counts.corrupted}
            </text>
            <title>The app. Drag it out of the ring to leave range. Click to connect.</title>
          </g>

          <g transform={`rotate(${slope} ${ROAD.x} ${ROAD.y})`}>
            <rect x={-200} y={ROAD.y} width={W + 400} height={200} className="opus-t-ground" />
            <line
              x1={-200}
              y1={ROAD.y + 6}
              x2={W + 200}
              y2={ROAD.y + 6}
              ref={roadDash}
              className="opus-t-road"
            />
            <g ref={rocks}>
              {Array.from({ length: rockCount }, (_v, i) => (
                <text
                  key={i}
                  x={20 + ((i * 97) % 640)}
                  y={ROAD.y + 2}
                  className="opus-t-rock"
                  onPointerDown={(event) => {
                    event.stopPropagation()
                    send({
                      type: 'overrides',
                      overrides: { bumpsDeg: clamp(overrides.bumpsDeg - 1.5, 0, 15) },
                    })
                  }}
                >
                  🪨
                </text>
              ))}
            </g>
            {!mounted ? (
              <g
                className="opus-t-ghost"
                onPointerDown={grabRider}
                transform={`translate(500 ${ROAD.y})`}
              >
                <circle cx={0} cy={-62} r={8} />
                <path d="M 0 -54 L 0 -24 M 0 -24 L -8 0 M 0 -24 L 8 0 M 0 -46 L -10 -30 M 0 -46 L 10 -30" />
                <text y={-76} className="opus-t-tag">
                  click to step on
                </text>
              </g>
            ) : null}
            <g
              className="opus-t-slope"
              onPointerDown={grabSlope}
              transform={`rotate(${-slope} 580 ${ROAD.y})`}
            >
              <circle cx={580} cy={ROAD.y} r={9} />
              <text x={580} y={ROAD.y - 14} className="opus-t-tag">
                {settings.slopePct}%
              </text>
              <title>Drag to tilt the hill</title>
            </g>
          </g>

          <g transform={`rotate(${slope} ${ROAD.x} ${ROAD.y})`}>
            <g transform={`translate(${HUB.x} ${HUB.y}) scale(${SCALE})`}>
              <circle r={TIRE_R} className="opus-t-tire" />
              <circle r={15} className="opus-t-rim" style={{ stroke: motorColor }} />
              {ride.motorTempC >= 60 ? (
                <circle r={20} fill={motorColor} opacity={0.35} filter="url(#opus-blur)" />
              ) : null}
              <g ref={spokes}>
                {[0, 60, 120].map((deg) => (
                  <line
                    key={deg}
                    x1={-13}
                    x2={13}
                    className="opus-t-spoke"
                    transform={`rotate(${deg})`}
                  />
                ))}
              </g>
              <circle r={4} fill={motorColor} />
              {overrides.motorTempOffsetC > 0 ? (
                <text
                  y={-4}
                  x={-24}
                  className="opus-t-sticker"
                  onPointerDown={(event) => {
                    event.stopPropagation()
                    send({
                      type: 'overrides',
                      overrides: {
                        motorTempOffsetC: clamp(overrides.motorTempOffsetC - 10, 0, 80),
                      },
                    })
                  }}
                >
                  🔥+{overrides.motorTempOffsetC}
                </text>
              ) : null}
              <g transform={`rotate(${-pitchView})`}>
                <g className="opus-t-deck" onPointerDown={grabPitch}>
                  <path
                    d={`M -${TIRE_R + 2} -4 A ${TIRE_R + 3} ${TIRE_R + 3} 0 1 1 ${TIRE_R + 2} -4`}
                    className="opus-t-fender"
                  />
                  <rect x={-118} y={-4} width={236} height={9} rx={4.5} className="opus-t-rail" />
                  <rect x={-112} y={-11} width={78} height={7} rx={3} className="opus-t-grip" />
                  <rect
                    x={34}
                    y={-11}
                    width={78}
                    height={7}
                    rx={3}
                    className={`opus-t-pad ${mounted ? 'on' : ''}`}
                  />
                  <rect x={-124} y={-9} width={10} height={16} rx={5} className="opus-t-bumper" />
                  <rect x={114} y={-9} width={10} height={16} rx={5} className="opus-t-bumper" />
                  <rect x={-102} y={5} width={60} height={13} rx={3} className="opus-t-box" />
                  <rect
                    x={-100}
                    y={7}
                    width={56 * ride.soc}
                    height={9}
                    rx={2}
                    className={`opus-t-soc ${ride.soc < 0.15 ? 'low' : ''}`}
                  />
                  <rect
                    x={42}
                    y={5}
                    width={60}
                    height={13}
                    rx={3}
                    className="opus-t-box"
                    style={{ stroke: ctrlColor }}
                  />
                  {ride.mosfetTempC >= 55 ? (
                    <rect
                      x={42}
                      y={5}
                      width={60}
                      height={13}
                      fill={ctrlColor}
                      opacity={0.4}
                      filter="url(#opus-blur)"
                    />
                  ) : null}
                  <line x1={104} y1={-4} x2={104} y2={-30} className="opus-t-antenna" />
                  <circle
                    cx={104}
                    cy={-31}
                    r={2.5}
                    className={`opus-t-antenna-tip ${board.link}`}
                  />
                  <title>
                    Grab the deck and tilt it to force pitch. Hold Shift when letting go to pin it.
                  </title>
                </g>
                <text x={72} y={15} className="opus-t-box-text">
                  {ride.mosfetTempC.toFixed(0)}°C
                </text>
                <text x={-72} y={15} className="opus-t-box-text">
                  {(ride.soc * 100).toFixed(0)}%
                </text>
                {board.lightsBits ? (
                  <path d="M 124 -2 L 200 -22 L 200 18 Z" className="opus-t-headlight" />
                ) : null}
                {overrides.mosfetTempOffsetC > 0 ? (
                  <text
                    x={72}
                    y={34}
                    className="opus-t-sticker"
                    onPointerDown={(event) => {
                      event.stopPropagation()
                      send({
                        type: 'overrides',
                        overrides: {
                          mosfetTempOffsetC: clamp(overrides.mosfetTempOffsetC - 10, 0, 80),
                        },
                      })
                    }}
                  >
                    🔥+{overrides.mosfetTempOffsetC}
                  </text>
                ) : null}
                {overrides.faultCode != null ? (
                  <g
                    className="opus-t-fault"
                    data-wheel="fault"
                    onPointerDown={(event) => {
                      event.stopPropagation()
                      setFaultEdit((open) => !open)
                    }}
                  >
                    <rect x={50} y={20} width={44} height={13} rx={3} />
                    <text x={72} y={30}>
                      ⚠ F{overrides.faultCode}
                    </text>
                    <title>Fault code. Scroll to change, click to edit or remove.</title>
                  </g>
                ) : null}
                {mounted ? (
                  <g className="opus-t-rider" data-wheel="rider" onPointerDown={grabRider}>
                    <path d={`M -62 -11 L ${-14 + leanX * 0.3} -66 L 62 -11`} />
                    <path d={`M ${-14 + leanX * 0.3} -66 L ${leanX} -118`} />
                    <ellipse
                      cx={leanX * 0.6 - 7}
                      cy={-90}
                      rx={belly * 0.8}
                      ry={belly}
                      className="opus-t-belly"
                    />
                    <circle cx={leanX + 2} cy={-132} r={11} />
                    <path
                      d={`M ${leanX * 0.9} -110 L ${leanX + 26} -92 M ${leanX * 0.9} -110 L ${leanX - 24} -90`}
                    />
                    <text x={leanX} y={-150} className="opus-t-tag">
                      {kg} kg
                    </text>
                    <title>
                      Rider: drag forward or back to lean (throttle), click to step off, scroll for
                      weight
                    </title>
                  </g>
                ) : null}
              </g>
            </g>
          </g>
          <text x={nose.x + 8} y={nose.y - 22} className="opus-t-tag dim">
            {board.lightsBits ? `lights ${board.lightsBits}` : ''}
          </text>
          <text
            x={hub.x}
            y={hub.y + TIRE_R * SCALE + 30}
            className={`opus-t-tag ${ride.motorTempC >= 80 ? 'warn' : ''}`}
          >
            motor {ride.motorTempC.toFixed(1)}°C · controller {ride.mosfetTempC.toFixed(1)}°C
          </text>

          {overrides.pitchDeg != null ? (
            <g
              className="opus-t-pin"
              onPointerDown={(e) => {
                e.stopPropagation()
                send({ type: 'overrides', overrides: { pitchDeg: null } })
              }}
            >
              <text x={hub.x - 100} y={hub.y - 90}>
                📌 pitch {overrides.pitchDeg}° — click to let go
              </text>
            </g>
          ) : (
            <text
              x={hub.x - 100}
              y={hub.y - 90}
              className={`opus-t-tag ${Math.abs(ride.pitchDeg) >= 10 ? 'warn' : ''}`}
            >
              pitch {ride.pitchDeg.toFixed(1)}°
            </text>
          )}

          <g className="opus-t-gate" transform={`translate(${antenna.x - 30} ${antenna.y - 44})`}>
            <g
              data-wheel="refuse"
              onPointerDown={(e) => {
                e.stopPropagation()
                setFaults({
                  refuseConnects:
                    e.altKey || e.button === 2
                      ? Math.max(0, f.refuseConnects - 1)
                      : f.refuseConnects + 1,
                })
              }}
              onContextMenu={(e) => e.preventDefault()}
            >
              <circle r={11} className={f.refuseConnects ? 'on' : ''} />
              <text y={4}>🔒</text>
              <text y={-15} className="opus-t-tag">
                {f.refuseConnects ? `refuse ${f.refuseConnects}` : ''}
              </text>
              <title>Padlock: click to refuse one more connect, right-click for one less</title>
            </g>
            <g
              transform="translate(-26 0)"
              data-wheel="handshake"
              onPointerDown={(e) => {
                e.stopPropagation()
                const steps = [0, 1000, 2000, 4000, 8000]
                const index = steps.indexOf(f.handshakeDelayMs)
                setFaults({ handshakeDelayMs: steps[(index + 1) % steps.length] })
              }}
            >
              <circle r={11} className={f.handshakeDelayMs ? 'on' : ''} />
              <text y={4}>⏳</text>
              <text y={-15} className="opus-t-tag">
                {f.handshakeDelayMs ? `${f.handshakeDelayMs / 1000}s` : ''}
              </text>
              <title>Hourglass: handshake delay. Click cycles, scroll fine-tunes.</title>
            </g>
          </g>

          <g
            className="opus-t-mailbox"
            onPointerDown={(e) => {
              e.stopPropagation()
              const index = WRITE_MODES.indexOf(f.configWrite)
              setFaults({
                configWrite:
                  WRITE_MODES[
                    (index + (e.altKey ? WRITE_MODES.length - 1 : 1)) % WRITE_MODES.length
                  ],
              })
            }}
            transform="translate(124 420)"
          >
            <line x1={0} y1={0} x2={0} y2={-34} />
            <rect
              x={-18}
              y={-58}
              width={36}
              height={24}
              rx={8}
              className={f.configWrite === 'ack' ? '' : 'on'}
            />
            <text y={-41}>
              {
                {
                  ack: '✉️',
                  timeout: '⌛',
                  'ack-not-applied': '🙃',
                  'applied-ack-lost': '📭',
                  'drop-link': '✂️',
                }[f.configWrite]
              }
            </text>
            <text y={-64} className="opus-t-tag">
              next write: {f.configWrite}
            </text>
            <text y={-76} className="opus-t-tag dim">
              held [{board.heldConfig.join(', ')}]
            </text>
            <title>Mailbox: how the next config write is answered. Click to cycle.</title>
          </g>

          <g className="opus-t-front-frame">
            <rect x={FRONT.x - 66} y={FRONT.y - 128} width={132} height={140} rx={8} />
            <text x={FRONT.x} y={FRONT.y - 112} className="opus-t-tag">
              {overrides.rollDeg != null
                ? `📌 roll ${overrides.rollDeg}°`
                : `roll ${ride.rollDeg.toFixed(1)}°`}
            </text>
          </g>
          <g transform={`translate(${FRONT.x} ${FRONT.y})`}>
            <line x1={-60} y1={0} x2={60} y2={0} className="opus-t-level" />
            <g transform={`rotate(${rollView})`} onPointerDown={grabRoll} className="opus-t-grab">
              <rect
                x={-15}
                y={-2 * TIRE_R}
                width={30}
                height={2 * TIRE_R}
                rx={13}
                className="opus-t-tire"
              />
              <path d="M -19 -30 C -19 -64 19 -64 19 -30" className="opus-t-fender" />
              <rect
                x={-46}
                y={-TIRE_R - 4}
                width={92}
                height={9}
                rx={4.5}
                className="opus-t-rail"
              />
              <rect
                x={-44}
                y={-TIRE_R - 15}
                width={43}
                height={11}
                rx={3}
                className={`opus-t-pad heel ${input.leftPad ? 'on' : ''}`}
                onPointerDown={holdHeel('KeyQ')}
              />
              <rect
                x={1}
                y={-TIRE_R - 15}
                width={43}
                height={11}
                rx={3}
                className={`opus-t-pad heel ${input.rightPad ? 'on' : ''}`}
                onPointerDown={holdHeel('KeyE')}
              />
              <title>Drag to roll (Shift on release pins). Hold a pad to lift that heel.</title>
            </g>
            {overrides.rollDeg != null ? (
              <text
                y={-92}
                className="opus-t-pin"
                onPointerDown={(e) => {
                  e.stopPropagation()
                  send({ type: 'overrides', overrides: { rollDeg: null } })
                }}
              >
                click to let go
              </text>
            ) : null}
          </g>

          <g className="opus-t-brick" data-wheel="brick">
            <path
              d={`M ${BRICK.x + 20} ${BRICK.y} Q ${(BRICK.x + plugAt.x) / 2} ${Math.max(BRICK.y, plugAt.y) + 40} ${plugAt.x} ${plugAt.y}`}
              className="opus-t-cable"
            />
            <rect
              x={BRICK.x - 22}
              y={BRICK.y - 14}
              width={44}
              height={28}
              rx={5}
              className={plugged ? 'on' : ''}
            />
            <text x={BRICK.x} y={BRICK.y + 4}>
              {shownAmps} A
            </text>
            <text x={BRICK.x} y={BRICK.y - 20} className="opus-t-tag">
              {plugged ? 'charging' : 'charger'}
            </text>
            <title>Charger: scroll to set amps, drag the plug into the battery port</title>
          </g>
          <g className="opus-t-plug" onPointerDown={grabPlug}>
            <rect
              x={plugAt.x - 7}
              y={plugAt.y - 5}
              width={14}
              height={10}
              rx={2}
              className={plugged ? 'on' : ''}
            />
          </g>
          {!plugged ? <circle cx={port.x} cy={port.y} r={4} className="opus-t-port" /> : null}

          <g className="opus-t-tray">
            <rect x={124} y={TRAY_Y - 22} width={424} height={42} rx={10} />
            {TRAY.map((item) => (
              <g key={item.kind} onPointerDown={pick(item.kind)} className="opus-t-grab">
                <text x={item.x} y={TRAY_Y + 2} className="opus-t-emoji">
                  {item.icon}
                </text>
                <text x={item.x} y={TRAY_Y + 15} className="opus-t-tag dim">
                  {item.label}
                </text>
              </g>
            ))}
          </g>

          <g className="opus-t-magnet opus-t-grab" onPointerDown={grabFree('magnet')}>
            {overrides.imuNoiseDeg > 0 ? (
              <line
                x1={magnetAt.x}
                y1={magnetAt.y}
                x2={controller.x}
                y2={controller.y}
                className="opus-t-field"
              />
            ) : null}
            <text x={magnetAt.x} y={magnetAt.y + 6} className="opus-t-emoji">
              🧲
            </text>
            <text x={magnetAt.x} y={magnetAt.y - 14} className="opus-t-tag">
              {overrides.imuNoiseDeg > 0 ? `IMU ±${overrides.imuNoiseDeg}°` : 'magnet'}
            </text>
            <title>Magnet: bring it near the controller to add IMU noise</title>
          </g>
          {overrides.bumpsDeg > 0 ? (
            <text x={300} y={ROAD.y + 50} className="opus-t-tag dim">
              bumps ±{overrides.bumpsDeg}° (click a rock to remove)
            </text>
          ) : null}

          {carry ? (
            <text x={carry.at.x} y={carry.at.y + 6} className="opus-t-emoji carried">
              {TRAY.find((item) => item.kind === carry.kind)?.icon}
            </text>
          ) : null}
          {snip ? (
            <text x={snip.x} y={snip.y + 6} className="opus-t-emoji opus-t-pop">
              ✂️
            </text>
          ) : null}
          {splash ? (
            <text x={splash.x} y={splash.y + 6} className="opus-t-emoji opus-t-pop">
              💦
            </text>
          ) : null}
        </svg>

        <Minimap state={state} />

        {phoneMenu ? <PhoneMenu state={state} message={message} setMessage={setMessage} /> : null}
        {faultEdit && overrides.faultCode != null ? (
          <div className="opus-t-pop-menu" style={{ right: '30%', top: '62%' }}>
            fault code
            <input
              type="number"
              value={overrides.faultCode}
              onChange={(event) =>
                send({
                  type: 'overrides',
                  overrides: { faultCode: clamp(Number(event.target.value), 0, 255) },
                })
              }
            />
            <button
              onClick={() => {
                send({ type: 'overrides', overrides: { faultCode: null } })
                setFaultEdit(false)
              }}
            >
              remove
            </button>
            <button onClick={() => setFaultEdit(false)}>done</button>
          </div>
        ) : null}
        {legend ? <Legend onClose={() => setLegend(false)} /> : null}
      </div>

      <Pack state={state} send={send} min={cellsMin} max={cellsMax} />

      <div className="opus-t-cartridges">
        {(Object.entries(state.scenarios) as Array<[ScenarioName, string]>).map(
          ([name, description]) => (
            <button
              key={name}
              title={description}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => send({ type: 'scenario', name })}
            >
              <i />
              {name}
            </button>
          ),
        )}
      </div>

      <div className={`opus-t-tape ${tape ? 'open' : ''}`}>
        <div className="opus-t-tape-head">
          <button onClick={() => setTape((open) => !open)}>🧾 traffic {tape ? '▴' : '▾'}</button>
          <label>
            <input
              type="checkbox"
              checked={showPolls}
              onChange={(event) => setShowPolls(event.target.checked)}
            />{' '}
            polls
          </label>
        </div>
        {traffic.map((entry, index) => (
          <div
            key={`${entry.atMs}-${index}`}
            className={`opus-t-tape-row ${entry.direction} ${entry.note ? 'noted' : ''}`}
          >
            <span>{new Date(entry.atMs).toLocaleTimeString(undefined, { hour12: false })}</span>
            <span>{entry.direction === 'rx' ? '→' : '←'}</span>
            <b>{entry.command}</b>
            <span>{entry.bytes || ''}</span>
            <em>{entry.note ?? ''}</em>
          </div>
        ))}
      </div>
    </div>
  )
}

function Minimap({ state }: { state: VirtualBoardState }) {
  const { canvas } = useTrackCanvas(state)
  return <canvas ref={canvas} className="opus-t-minimap" />
}

function PhoneMenu(props: {
  state: VirtualBoardState
  message: string | null
  setMessage: (message: string) => void
}) {
  const done = (promise: Promise<string>) =>
    promise.then(props.setMessage, (error) => props.setMessage(String(error)))
  return (
    <div
      className="opus-t-pop-menu"
      style={{ left: '4%', top: '8%' }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <b>Connect the app</b>
      <button onClick={() => done(launchApp('android'))}>Android (adb)</button>
      <button onClick={() => done(launchApp('ios'))}>iOS Simulator</button>
      <button onClick={() => done(copyAppLink(props.state))}>Copy app link</button>
      <small>
        {props.state.board.attached
          ? `attached: ${props.state.board.platform ?? '?'} · board ${props.state.board.appBoardId ?? '?'}${props.state.board.scanning ? ' · scanning' : ''}`
          : 'no app attached'}
      </small>
      {props.message ? <small>{props.message}</small> : null}
    </div>
  )
}

function Legend({ onClose }: { onClose: () => void }) {
  const rows: Array<[string, string]> = [
    ['W/S A/D · Space · Q/E · L · R', 'ride, mount, lift heel, drop link, reset (gamepad too)'],
    ['drag rider', 'lean = throttle; click rider or ghost to step on/off; scroll = weight'],
    ['hold a pad (front view)', 'lift that heel'],
    ['drag deck / front view', 'force pitch / roll; Shift on release pins it'],
    ['drag sun', 'ambient temperature'],
    ['drag lamp toward motor', 'heat multiplier'],
    ['drop 🔥 on motor or controller', '+10 °C offset; click a sticker to peel 10'],
    ['drop 🧊 on the board', 'cool down'],
    ['drop 🪨 on the road', '+1.5° bumps; click a rock to remove'],
    ['bring 🧲 near the controller', 'IMU noise'],
    ['drag the hill handle', 'slope'],
    ['drop ⚠️ on the controller', 'fault code; scroll or click to edit'],
    ['drag the phone', 'outside the ring = out of range; click to connect'],
    ['click the radio path', 'snip: drop link'],
    [
      'drop 🐢 🌧 ⚡ 〰 ⋯ on the path',
      'latency, lost replies, bad CRC, jitter, fragments; scroll/click to tune',
    ],
    ['🔒 / ⏳ by the antenna', 'refuse next N connects / handshake delay'],
    ['mailbox', 'next config-write outcome (Alt-click goes back)'],
    ['charger', 'scroll for amps, drag the plug into the battery port'],
    [
      'pack strip',
      'click a cell = weak, drag it down = sag; drag the level = SoC; drag ⊕ = cells; chip = BMS',
    ],
  ]
  return (
    <div className="opus-t-legend" onClick={onClose}>
      {rows.map(([gesture, effect]) => (
        <div key={gesture}>
          <b>{gesture}</b>
          <span>{effect}</span>
        </div>
      ))}
    </div>
  )
}

function Pack(props: { state: VirtualBoardState; send: Send; min: number; max: number }) {
  const { state, send } = props
  const { ride, overrides, settings, board } = state
  const [cellsDrag, setCellsDrag] = useState<number | null>(null)

  const grabCell = (index: number) => (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    const startY = event.clientY
    let moved = false
    const move = (e: PointerEvent) => {
      const dy = e.clientY - startY
      if (Math.abs(dy) > 4) moved = true
      if (moved)
        send({
          type: 'overrides',
          overrides: {
            weakCell: index,
            weakCellSagMv: Math.round(clamp(dy * 5, 0, 500) / 10) * 10,
          },
        })
    }
    const up = () => {
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', up)
      if (moved) return
      if (overrides.weakCell === index)
        send({ type: 'overrides', overrides: { weakCell: null, weakCellSagMv: 0 } })
      else
        send({
          type: 'overrides',
          overrides: { weakCell: index, weakCellSagMv: overrides.weakCellSagMv || 180 },
        })
    }
    addEventListener('pointermove', move)
    addEventListener('pointerup', up)
  }

  const grabLevel = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    const rect = event.currentTarget.getBoundingClientRect()
    const set = (clientY: number) =>
      send({
        type: 'soc',
        soc: Math.round(clamp(1 - (clientY - rect.top) / rect.height, 0, 1) * 100) / 100,
      })
    set(event.clientY)
    const move = (e: PointerEvent) => set(e.clientY)
    const up = () => {
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', up)
    }
    addEventListener('pointermove', move)
    addEventListener('pointerup', up)
  }

  const grabEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    const startX = event.clientX
    const start = settings.cells
    const pick = (clientX: number) => clamp(start + Math.round((clientX - startX) / 18), 10, 30)
    const move = (e: PointerEvent) => setCellsDrag(pick(e.clientX))
    const up = (e: PointerEvent) => {
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', up)
      setCellsDrag(null)
      const cells = pick(e.clientX)
      if (cells !== start) send({ type: 'settings', settings: { cells } })
    }
    addEventListener('pointermove', move)
    addEventListener('pointerup', up)
  }

  const shownCells = cellsDrag ?? settings.cells
  return (
    <div className="opus-t-pack">
      <div className="opus-t-level" onPointerDown={grabLevel} title="Drag the level to set SoC">
        <i style={{ height: `${ride.soc * 100}%` }} className={ride.soc < 0.15 ? 'low' : ''} />
        <b>{(ride.soc * 100).toFixed(0)}%</b>
      </div>
      <button
        className={`opus-t-bms ${board.faults.bmsEnabled ? 'on' : ''}`}
        onClick={() => send({ type: 'faults', faults: { bmsEnabled: !board.faults.bmsEnabled } })}
        title="BMS chip: click to pull it out or plug it back"
      >
        BMS
        <small>{board.faults.bmsEnabled ? 'in' : 'out'}</small>
      </button>
      <div className="opus-t-cells">
        {Array.from({ length: shownCells }, (_v, index) => {
          const voltage = ride.cellVoltages[index]
          const weak = overrides.weakCell === index
          return (
            <div
              key={index}
              className={`opus-t-cell ${weak ? 'weak' : ''} ${voltage === props.min ? 'min' : ''} ${voltage == null ? 'ghost' : ''}`}
              onPointerDown={voltage == null ? undefined : grabCell(index)}
              title={
                voltage == null
                  ? 'new cell'
                  : `cell ${index + 1}: ${voltage.toFixed(3)} V — click = weak, drag down = sag`
              }
            >
              <i
                style={{
                  height: `${voltage == null ? 0 : clamp(((voltage - 3) / 1.2) * 100, 4, 100)}%`,
                }}
              />
              {weak ? <em>−{overrides.weakCellSagMv}</em> : null}
            </div>
          )
        })}
        <div
          className="opus-t-cell-end"
          onPointerDown={grabEnd}
          title="Drag sideways to add or remove cells"
        >
          ⊕
        </div>
      </div>
      <div className="opus-t-pack-text">
        <b>
          {shownCells}s · {ride.batteryVoltageV.toFixed(1)} V
        </b>
        <span>
          Δ {((props.max - props.min) * 1000).toFixed(0)} mV · {props.min.toFixed(3)}–
          {props.max.toFixed(3)}
        </span>
        <span className="opus-t-nudge">
          <button
            onClick={() =>
              send({
                type: 'settings',
                settings: { capacityAh: clamp(settings.capacityAh - 1, 2, 30) },
              })
            }
          >
            −
          </button>
          {settings.capacityAh} Ah
          <button
            onClick={() =>
              send({
                type: 'settings',
                settings: { capacityAh: clamp(settings.capacityAh + 1, 2, 30) },
              })
            }
          >
            +
          </button>
        </span>
        <span className="opus-t-nudge">
          <button
            onClick={() =>
              send({
                type: 'settings',
                settings: { riderKg: clamp(settings.riderKg - 5, 40, 140) },
              })
            }
          >
            −
          </button>
          rider {settings.riderKg} kg
          <button
            onClick={() =>
              send({
                type: 'settings',
                settings: { riderKg: clamp(settings.riderKg + 5, 40, 140) },
              })
            }
          >
            +
          </button>
        </span>
      </div>
    </div>
  )
}
