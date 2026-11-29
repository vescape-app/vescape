import { useCallback, useEffect, useRef, useState } from 'react'

import type { ConfigWriteMode, Faults } from '../board.ts'
import type { Control, ScenarioName, VirtualBoardState } from '../control.ts'
import type { RideInput, RideOverrides, RideSettings } from '../ride.ts'

export type Send = (control: Control) => void

export const STATE_NAMES: Record<number, string> = {
  [-1]: 'FAULT',
  0: 'STARTUP',
  1: 'RUNNING',
  2: 'TILTBACK',
  3: 'WHEELSLIP',
  4: 'UPSIDEDOWN',
  5: 'FLYWHEEL',
  6: 'FAULT_PITCH',
  7: 'FAULT_ROLL',
  8: 'FAULT_SW_HALF',
  9: 'FAULT_SW_FULL',
  11: 'FAULT_STARTUP',
}

export const WRITE_MODES: ConfigWriteMode[] = [
  'ack',
  'timeout',
  'ack-not-applied',
  'applied-ack-lost',
  'drop-link',
]
const DEADZONE = 0.12
const INPUT_SEND_MS = 40
const RIDE_KEYS = new Set([
  'KeyW',
  'KeyS',
  'KeyA',
  'KeyD',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'KeyQ',
  'KeyE',
  'Space',
  'KeyL',
  'KeyR',
])

export type RideControls = {
  gamepad: string | null
  hold: (code: string, down: boolean) => void
  toggleMount: () => void
  reset: () => void
}

function isTyping(target: EventTarget | null): boolean {
  if (target instanceof HTMLSelectElement) return true
  return target instanceof HTMLInputElement && target.type !== 'range' && target.type !== 'checkbox'
}

export function useServer(): { state: VirtualBoardState | null; online: boolean; send: Send } {
  const [state, setState] = useState<VirtualBoardState | null>(null)
  const [online, setOnline] = useState(false)
  const socket = useRef<WebSocket | null>(null)

  useEffect(() => {
    let closed = false
    let retry: ReturnType<typeof setTimeout> | undefined
    const open = () => {
      const ws = new WebSocket(
        `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ui`,
      )
      socket.current = ws
      ws.onopen = () => setOnline(true)
      ws.onmessage = (event) => setState(JSON.parse(event.data as string) as VirtualBoardState)
      ws.onclose = () => {
        setOnline(false)
        if (!closed) retry = setTimeout(open, 1000)
      }
    }
    open()
    return () => {
      closed = true
      clearTimeout(retry)
      socket.current?.close()
    }
  }, [])

  const send = useCallback<Send>((control) => {
    if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify(control))
  }, [])

  return { state, online, send }
}

function axis(value: number | undefined): number {
  if (value == null || Math.abs(value) < DEADZONE) return 0
  return Math.sign(value) * ((Math.abs(value) - DEADZONE) / (1 - DEADZONE))
}

export function useRideInput(send: Send, state: VirtualBoardState | null): RideControls {
  const [gamepad, setGamepad] = useState<string | null>(null)
  const keys = useRef(new Set<string>())
  const mounted = useRef(false)
  const lifted = useRef({ left: false, right: false })
  const pressed = useRef<boolean[]>([])
  const last = useRef<{ input: RideInput; atMs: number } | null>(null)
  const latest = useRef(state)
  latest.current = state

  const leftPad = state?.input.leftPad
  const rightPad = state?.input.rightPad
  useEffect(() => {
    if (leftPad === rightPad) mounted.current = Boolean(leftPad)
  }, [leftPad, rightPad])

  const toggleMount = useCallback(() => {
    mounted.current = !mounted.current
  }, [])

  const reset = useCallback(() => {
    mounted.current = false
    keys.current.clear()
    send({ type: 'scenario', name: 'reset' })
  }, [send])

  const hold = useCallback((code: string, down: boolean) => {
    if (down) keys.current.add(code)
    else keys.current.delete(code)
  }, [])

  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (isTyping(event.target) || !RIDE_KEYS.has(event.code)) return
      event.preventDefault()
      keys.current.add(event.code)
      if (event.repeat) return
      if (event.code === 'Space') toggleMount()
      if (event.code === 'KeyL') send({ type: 'drop-link' })
      if (event.code === 'KeyR') reset()
    }
    const up = (event: KeyboardEvent) => {
      keys.current.delete(event.code)
      if (!isTyping(event.target) && RIDE_KEYS.has(event.code)) event.preventDefault()
    }
    const release = () => keys.current.clear()
    addEventListener('keydown', down)
    addEventListener('keyup', up)
    addEventListener('blur', release)
    return () => {
      removeEventListener('keydown', down)
      removeEventListener('keyup', up)
      removeEventListener('blur', release)
    }
  }, [send, toggleMount, reset])

  useEffect(() => {
    let frame = 0
    const loop = () => {
      frame = requestAnimationFrame(loop)
      const pad = navigator.getGamepads().find((candidate) => candidate != null) ?? null
      setGamepad((current) => (current === (pad?.id ?? null) ? current : (pad?.id ?? null)))
      let throttle = 0
      let carve = 0
      const k = keys.current
      if (k.has('KeyW') || k.has('ArrowUp')) throttle += 1
      if (k.has('KeyS') || k.has('ArrowDown')) throttle -= 1
      if (k.has('KeyA') || k.has('ArrowLeft')) carve -= 1
      if (k.has('KeyD') || k.has('ArrowRight')) carve += 1
      lifted.current = { left: k.has('KeyQ'), right: k.has('KeyE') }
      if (pad) {
        const button = (index: number) => pad.buttons[index]?.pressed ?? false
        const edge = (index: number) => {
          const now = button(index)
          const was = pressed.current[index] ?? false
          pressed.current[index] = now
          return now && !was
        }
        const triggers = (pad.buttons[7]?.value ?? 0) - (pad.buttons[6]?.value ?? 0)
        throttle = throttle || (Math.abs(triggers) > 0.05 ? triggers : -axis(pad.axes[1]))
        carve = carve || axis(pad.axes[2]) || axis(pad.axes[0])
        lifted.current = {
          left: lifted.current.left || button(4),
          right: lifted.current.right || button(5),
        }
        if (edge(0)) toggleMount()
        if (edge(1)) send({ type: 'drop-link' })
        if (edge(3))
          send({
            type: 'faults',
            faults: { inRange: !(latest.current?.board.faults.inRange ?? true) },
          })
        if (edge(2)) reset()
      }
      const input: RideInput = {
        throttle: Math.round(throttle * 100) / 100,
        carve: Math.round(carve * 100) / 100,
        leftPad: mounted.current && !lifted.current.left,
        rightPad: mounted.current && !lifted.current.right,
      }
      const previous = last.current
      const changed =
        !previous ||
        previous.input.throttle !== input.throttle ||
        previous.input.carve !== input.carve ||
        previous.input.leftPad !== input.leftPad ||
        previous.input.rightPad !== input.rightPad
      const now = performance.now()
      if (changed && (!previous || now - previous.atMs >= INPUT_SEND_MS)) {
        last.current = { input, atMs: now }
        send({ type: 'input', input })
      }
    }
    frame = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(frame)
  }, [send, toggleMount, reset])

  return { gamepad, hold, toggleMount, reset }
}

export function HoldButton(props: {
  code: string
  label: string
  title: string
  active: boolean
  hold: RideControls['hold']
}) {
  const { code, hold } = props
  const release = () => hold(code, false)
  return (
    <button
      className={`hold ${props.active ? 'active' : ''}`}
      title={props.title}
      onMouseDown={(event) => event.preventDefault()}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId)
        hold(code, true)
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
    >
      {props.label}
    </button>
  )
}

export function ridePrompt(state: VirtualBoardState, mounted: boolean): string {
  const { ride } = state
  if (!mounted) return 'No rider on the board. Step on with Space or the button, then hold W.'
  if (!state.input.leftPad || !state.input.rightPad)
    return 'One heel lifted. Release Q/E to put it back down.'
  if (ride.state === 8 || ride.state === 9)
    return 'Footpad fault: you stepped off at speed. Step off and on again to re-engage.'
  if (Math.abs(ride.speedKmh) < 1)
    return 'Engaged. Hold W or ▲ to ride, S or ▼ to brake, A/D or ◀ ▶ to carve.'
  if (ride.state === 2) return 'Tiltback: duty is past 80%. Ease off.'
  return 'Riding. Q/E lift a heel, L drops the link, Space steps off.'
}

export function DrivePad({
  state,
  controls,
}: {
  state: VirtualBoardState
  controls: RideControls
}) {
  const { input } = state
  const mounted = input.leftPad || input.rightPad
  const { hold } = controls
  return (
    <div className="drive">
      <button
        className={`mount ${mounted ? 'on' : ''}`}
        onMouseDown={(event) => event.preventDefault()}
        onClick={controls.toggleMount}
      >
        {mounted ? 'Step off' : 'Step on'} <kbd>Space</kbd>
      </button>
      <div className="dpad">
        <span />
        <HoldButton
          code="KeyW"
          label="▲"
          title="Accelerate (W)"
          active={input.throttle > 0}
          hold={hold}
        />
        <span />
        <HoldButton
          code="KeyA"
          label="◀"
          title="Carve left (A)"
          active={input.carve < 0}
          hold={hold}
        />
        <HoldButton
          code="KeyS"
          label="▼"
          title="Brake (S)"
          active={input.throttle < 0}
          hold={hold}
        />
        <HoldButton
          code="KeyD"
          label="▶"
          title="Carve right (D)"
          active={input.carve > 0}
          hold={hold}
        />
      </div>
      <p className="prompt">{ridePrompt(state, mounted)}</p>
    </div>
  )
}

export function Slider(props: {
  label: string
  value: number
  min: number
  max: number
  step?: number
  unit?: string
  onChange: (value: number) => void
}) {
  return (
    <label className="slider">
      <span>
        {props.label}
        <b>
          {props.value}
          {props.unit ?? ''}
        </b>
      </span>
      <input
        type="range"
        min={props.min}
        max={props.max}
        step={props.step ?? 1}
        value={props.value}
        onChange={(event) => props.onChange(Number(event.target.value))}
      />
    </label>
  )
}

export function Toggle(props: {
  label: string
  value: boolean
  onChange: (value: boolean) => void
}) {
  return (
    <label className="toggle">
      <input
        type="checkbox"
        checked={props.value}
        onChange={(event) => props.onChange(event.target.checked)}
      />
      {props.label}
    </label>
  )
}

export function Stat(props: { label: string; value: string; tone?: 'warn' | 'bad' }) {
  return (
    <div className={`stat ${props.tone ?? ''}`}>
      <span>{props.label}</span>
      <b>{props.value}</b>
    </div>
  )
}

const WHEEL_RADIUS_M = 0.14
const TIRE_R = 26

const ROAD_UNITS_PER_M = 40
const ROAD_DASH_PERIOD = 40

function useWheelSpin(speedKmh: number) {
  const spokes = useRef<SVGGElement>(null)
  const road = useRef<SVGLineElement>(null)
  const speed = useRef(speedKmh)
  speed.current = speedKmh
  useEffect(() => {
    let frame = 0
    let angleDeg = 0
    let roadOffset = 0
    let lastMs = performance.now()
    const loop = (nowMs: number) => {
      frame = requestAnimationFrame(loop)
      const dtS = Math.min(0.1, (nowMs - lastMs) / 1000)
      lastMs = nowMs
      const speedMps = speed.current / 3.6
      angleDeg = (angleDeg + (speedMps * dtS * 180) / (Math.PI * WHEEL_RADIUS_M)) % 360
      roadOffset = (roadOffset + speedMps * dtS * ROAD_UNITS_PER_M) % ROAD_DASH_PERIOD
      spokes.current?.setAttribute('transform', `rotate(${angleDeg.toFixed(1)})`)
      road.current?.setAttribute('stroke-dashoffset', roadOffset.toFixed(1))
    }
    frame = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(frame)
  }, [])
  return { spokes, road }
}

export function angleTone(deg: number, warn: number, bad: number): string {
  const size = Math.abs(deg)
  return size >= bad ? 'bad' : size >= warn ? 'warn' : ''
}

function arcPath(radius: number, fromDeg: number, toDeg: number): string {
  const point = (deg: number) => {
    const rad = (deg * Math.PI) / 180
    return `${(radius * Math.cos(rad)).toFixed(2)} ${(radius * Math.sin(rad)).toFixed(2)}`
  }
  const sweep = toDeg > fromDeg ? 1 : 0
  return `M ${point(fromDeg)} A ${radius} ${radius} 0 0 ${sweep} ${point(toDeg)}`
}

function AngleLabel(props: { label: string; deg: number; warn: number; bad: number }) {
  return (
    <div className={`angle ${angleTone(props.deg, props.warn, props.bad)}`}>
      <span>{props.label}</span>
      <b>
        {props.deg > 0 ? '+' : ''}
        {props.deg.toFixed(1)}°
      </b>
    </div>
  )
}

export function Board(props: {
  pitchDeg: number
  rollDeg: number
  speedKmh: number
  leftPad: boolean
  rightPad: boolean
}) {
  const { spokes, road } = useWheelSpin(props.speedKmh)
  const pitch = Math.max(-45, Math.min(45, props.pitchDeg))
  const roll = Math.max(-80, Math.min(80, props.rollDeg))
  const pad = (on: boolean) => `pad ${on ? 'on' : ''}`
  return (
    <div className="board-views">
      <figure>
        <AngleLabel label="pitch" deg={props.pitchDeg} warn={10} bad={20} />
        <svg viewBox="-130 -62 260 124" aria-label="side view">
          <line x1="-130" y1="46" x2="130" y2="46" className="ground" />
          <line ref={road} x1="-130" y1="51" x2="130" y2="51" className="road" />
          <g transform="translate(0 20)">
            <line x1="-122" y1="0" x2="122" y2="0" className="level" />
            {Math.abs(pitch) >= 0.5 ? <path d={arcPath(112, 0, -pitch)} className="arc" /> : null}
            <circle r={TIRE_R} className="tire" />
            <circle r={TIRE_R - 4} className="tread" />
            <circle r="15" className="rim" />
            <g ref={spokes}>
              {[0, 60, 120].map((deg) => (
                <line key={deg} x1="-13" x2="13" className="spoke" transform={`rotate(${deg})`} />
              ))}
            </g>
            <circle r="4" className="hub" />
            <g transform={`rotate(${-pitch})`}>
              <path
                d={`M -${TIRE_R + 2} -4 A ${TIRE_R + 3} ${TIRE_R + 3} 0 1 1 ${TIRE_R + 2} -4`}
                className="fender"
              />
              <rect x="-118" y="-4" width="236" height="9" rx="4.5" className="rail" />
              <rect x="-112" y="-11" width="78" height="7" rx="3" className="grip" />
              <rect
                x="34"
                y="-11"
                width="78"
                height="7"
                rx="3"
                className={pad(props.leftPad || props.rightPad)}
              />
              <rect x="-124" y="-9" width="10" height="16" rx="5" className="bumper" />
              <rect x="114" y="-9" width="10" height="16" rx="5" className="bumper" />
              <path d="M 96 -20 L 112 -20 M 106 -25 L 112 -20 L 106 -15" className="nose" />
            </g>
          </g>
        </svg>
      </figure>
      <figure>
        <AngleLabel label="roll" deg={props.rollDeg} warn={15} bad={30} />
        <svg viewBox="-62 -62 124 124" aria-label="front view">
          <line x1="-62" y1="46" x2="62" y2="46" className="ground" />
          <g transform="translate(0 46)">
            {Math.abs(roll) >= 0.5 ? (
              <path d={arcPath(52, -90, -90 + roll)} className="arc" />
            ) : null}
            <line x1="0" y1="0" x2="0" y2="-58" className="level" />
            <g transform={`rotate(${roll})`}>
              <rect
                x="-15"
                y={-2 * TIRE_R}
                width="30"
                height={2 * TIRE_R}
                rx="13"
                className="tire"
              />
              <line x1="-11" y1={-TIRE_R} x2="11" y2={-TIRE_R} className="tread-line" />
              <path d="M -19 -30 C -19 -64 19 -64 19 -30" className="fender" />
              <rect x="-46" y={-TIRE_R - 4} width="92" height="9" rx="4.5" className="rail" />
              <rect
                x="-44"
                y={-TIRE_R - 11}
                width="43"
                height="7"
                rx="3"
                className={pad(props.leftPad)}
              />
              <rect
                x="1"
                y={-TIRE_R - 11}
                width="43"
                height="7"
                rx="3"
                className={pad(props.rightPad)}
              />
            </g>
          </g>
        </svg>
      </figure>
    </div>
  )
}

export function Cells(props: { voltages: number[]; weakCell: number | null }) {
  const min = Math.min(...props.voltages)
  const max = Math.max(...props.voltages)
  return (
    <div className="cells">
      {props.voltages.map((voltage, index) => (
        <div
          key={index}
          className={`cell ${voltage === min ? 'min' : ''} ${index === props.weakCell ? 'weak' : ''}`}
          title={`cell ${index + 1}: ${voltage.toFixed(3)} V`}
          style={{ height: `${Math.max(4, Math.min(100, ((voltage - 3) / 1.2) * 100))}%` }}
        />
      ))}
      <small>
        Δ {((max - min) * 1000).toFixed(0)} mV · {min.toFixed(3)}–{max.toFixed(3)} V
      </small>
    </div>
  )
}

export function RidePanel({
  state,
  send,
  controls,
}: {
  state: VirtualBoardState
  send: Send
  controls: RideControls
}) {
  const { ride, settings, input } = state
  const setSettings = (next: Partial<RideSettings>) => send({ type: 'settings', settings: next })
  const tempTone = (value: number, warn: number, bad: number) =>
    value >= bad ? 'bad' : value >= warn ? 'warn' : undefined
  return (
    <section className="panel ride">
      <header>
        <h2>Ride</h2>
        <button
          className="reset"
          title="Stop, cool down and restore default settings and faults (R)"
          onMouseDown={(event) => event.preventDefault()}
          onClick={controls.reset}
        >
          Reset <kbd>R</kbd>
        </button>
        <div className="segmented">
          {(['live', 'replay'] as const).map((mode) => (
            <button
              key={mode}
              className={ride.mode === mode ? 'active' : ''}
              onClick={() => send({ type: 'mode', mode })}
            >
              {mode}
            </button>
          ))}
        </div>
      </header>
      <div className="speed">
        <b>{Math.abs(ride.speedKmh).toFixed(1)}</b> km/h
        <span className={`state ${ride.state === 1 || ride.state === 2 ? 'on' : ''}`}>
          {STATE_NAMES[ride.state] ?? ride.state}
        </span>
        {ride.mode === 'replay' && (
          <span className="replay">
            {(ride.replayPositionMs / 1000).toFixed(0)} /{' '}
            {(ride.replayDurationMs / 1000).toFixed(0)} s
          </span>
        )}
      </div>
      <DrivePad state={state} controls={controls} />
      <Board
        pitchDeg={ride.pitchDeg}
        rollDeg={ride.rollDeg}
        speedKmh={ride.speedKmh}
        leftPad={input.leftPad}
        rightPad={input.rightPad}
      />
      <div className="stats">
        <Stat
          label="duty"
          value={`${ride.dutyPct}%`}
          tone={ride.dutyPct >= 80 ? 'warn' : undefined}
        />
        <Stat label="motor A" value={ride.motorCurrentA.toFixed(1)} />
        <Stat label="battery A" value={ride.batteryCurrentA.toFixed(1)} />
        <Stat label="voltage" value={`${ride.batteryVoltageV.toFixed(1)} V`} />
        <Stat
          label={settings.chargerA > 0 ? 'SoC ⚡ charging' : 'SoC'}
          value={`${(ride.soc * 100).toFixed(1)}%`}
          tone={ride.soc < 0.15 ? 'bad' : undefined}
        />
        <Stat
          label="controller"
          value={`${ride.mosfetTempC.toFixed(1)} °C`}
          tone={tempTone(ride.mosfetTempC, 60, 75)}
        />
        <Stat
          label="motor"
          value={`${ride.motorTempC.toFixed(1)} °C`}
          tone={tempTone(ride.motorTempC, 80, 100)}
        />
        <Stat label="odometer" value={`${ride.odometerKm.toFixed(2)} km`} />
        <Stat
          label="footpads"
          value={['off', 'half', 'full'][ride.switchState] ?? String(ride.switchState)}
        />
        <Stat label="heading" value={`${ride.headingDeg.toFixed(0)}°`} />
      </div>
      <Cells voltages={ride.cellVoltages} weakCell={state.overrides.weakCell} />
      <div className="controls">
        <Slider
          label="throttle"
          value={input.throttle}
          min={-1}
          max={1}
          step={0.05}
          onChange={(throttle) => send({ type: 'input', input: { throttle } })}
        />
        <Slider
          label="carve"
          value={input.carve}
          min={-1}
          max={1}
          step={0.05}
          onChange={(carve) => send({ type: 'input', input: { carve } })}
        />
        <div className="row">
          <Toggle
            label="left pad"
            value={input.leftPad}
            onChange={(leftPad) => send({ type: 'input', input: { leftPad } })}
          />
          <Toggle
            label="right pad"
            value={input.rightPad}
            onChange={(rightPad) => send({ type: 'input', input: { rightPad } })}
          />
        </div>
        <Slider
          label="rider"
          value={settings.riderKg}
          min={40}
          max={140}
          unit=" kg"
          onChange={(riderKg) => setSettings({ riderKg })}
        />
        <Slider
          label="slope"
          value={settings.slopePct}
          min={-20}
          max={20}
          unit="%"
          onChange={(slopePct) => setSettings({ slopePct })}
        />
        <Slider
          label="ambient"
          value={settings.ambientC}
          min={-10}
          max={45}
          unit=" °C"
          onChange={(ambientC) => setSettings({ ambientC })}
        />
        <Slider
          label="heat ×"
          value={settings.heatMultiplier}
          min={1}
          max={50}
          onChange={(heatMultiplier) => setSettings({ heatMultiplier })}
        />
        <Slider
          label="cells (series)"
          value={settings.cells}
          min={10}
          max={30}
          onChange={(cells) => setSettings({ cells })}
        />
        <Slider
          label="capacity"
          value={settings.capacityAh}
          min={2}
          max={30}
          unit=" Ah"
          onChange={(capacityAh) => setSettings({ capacityAh })}
        />
        <Slider
          label="set SoC"
          value={Math.round(ride.soc * 100)}
          min={0}
          max={100}
          unit="%"
          onChange={(soc) => send({ type: 'soc', soc: soc / 100 })}
        />
        <Slider
          label="charger (0 = unplugged)"
          value={settings.chargerA}
          min={0}
          max={10}
          step={0.5}
          unit=" A"
          onChange={(chargerA) => setSettings({ chargerA })}
        />
      </div>
    </section>
  )
}

export function NumberField(props: {
  label: string
  value: number | null
  onChange: (value: number | null) => void
  placeholder?: string
}) {
  return (
    <label className="number">
      <span>{props.label}</span>
      <input
        type="number"
        value={props.value ?? ''}
        placeholder={props.placeholder ?? 'off'}
        onChange={(event) =>
          props.onChange(event.target.value === '' ? null : Number(event.target.value))
        }
      />
    </label>
  )
}

export function OverridesPanel({ state, send }: { state: VirtualBoardState; send: Send }) {
  const o = state.overrides
  const set = (overrides: Partial<RideOverrides>) => send({ type: 'overrides', overrides })
  return (
    <section className="panel">
      <header>
        <h2>Overrides</h2>
        <button
          title="Drop controller and motor temperature to ambient"
          onClick={() => send({ type: 'cool-down' })}
        >
          Cool down
        </button>
      </header>
      <Slider
        label="controller temp +"
        value={o.mosfetTempOffsetC}
        min={0}
        max={80}
        unit=" °C"
        onChange={(mosfetTempOffsetC) => set({ mosfetTempOffsetC })}
      />
      <Slider
        label="motor temp +"
        value={o.motorTempOffsetC}
        min={0}
        max={80}
        unit=" °C"
        onChange={(motorTempOffsetC) => set({ motorTempOffsetC })}
      />
      <div className="row">
        <NumberField
          label="weak cell #"
          value={o.weakCell == null ? null : o.weakCell + 1}
          onChange={(value) => set({ weakCell: value == null ? null : value - 1 })}
        />
        <NumberField
          label="sag mV"
          value={o.weakCellSagMv}
          onChange={(value) => set({ weakCellSagMv: value ?? 0 })}
          placeholder="0"
        />
      </div>
      <Slider
        label="bumps while riding ±"
        value={o.bumpsDeg}
        min={0}
        max={15}
        step={0.5}
        unit="°"
        onChange={(bumpsDeg) => set({ bumpsDeg })}
      />
      <Slider
        label="IMU noise ±"
        value={o.imuNoiseDeg}
        min={0}
        max={5}
        step={0.1}
        unit="°"
        onChange={(imuNoiseDeg) => set({ imuNoiseDeg })}
      />
      <div className="row">
        <NumberField
          label="pitch °"
          value={o.pitchDeg}
          onChange={(pitchDeg) => set({ pitchDeg })}
        />
        <NumberField label="roll °" value={o.rollDeg} onChange={(rollDeg) => set({ rollDeg })} />
        <NumberField
          label="fault code"
          value={o.faultCode}
          onChange={(faultCode) => set({ faultCode })}
        />
      </div>
    </section>
  )
}

export function LinkPanel({ state, send }: { state: VirtualBoardState; send: Send }) {
  const f = state.board.faults
  const set = (faults: Partial<Faults>) => send({ type: 'faults', faults })
  return (
    <section className="panel">
      <header>
        <h2>Link</h2>
        <span className={`pill ${state.board.link}`}>{state.board.link}</span>
      </header>
      <div className="row">
        <Toggle label="in range" value={f.inRange} onChange={(inRange) => set({ inRange })} />
        <Toggle label="BMS" value={f.bmsEnabled} onChange={(bmsEnabled) => set({ bmsEnabled })} />
        <button onClick={() => send({ type: 'drop-link' })}>Drop link</button>
      </div>
      <div className="row">
        <NumberField
          label="refuse next"
          value={f.refuseConnects}
          onChange={(value) => set({ refuseConnects: value ?? 0 })}
          placeholder="0"
        />
        <NumberField
          label="handshake ms"
          value={f.handshakeDelayMs}
          onChange={(value) => set({ handshakeDelayMs: value ?? 0 })}
          placeholder="0"
        />
      </div>
      <Slider
        label="latency"
        value={f.latencyMs}
        min={0}
        max={1000}
        step={10}
        unit=" ms"
        onChange={(latencyMs) => set({ latencyMs })}
      />
      <Slider
        label="jitter"
        value={f.jitterMs}
        min={0}
        max={1000}
        step={10}
        unit=" ms"
        onChange={(jitterMs) => set({ jitterMs })}
      />
      <Slider
        label="drop replies"
        value={f.dropPercent}
        min={0}
        max={100}
        unit="%"
        onChange={(dropPercent) => set({ dropPercent })}
      />
      <Slider
        label="corrupt CRC"
        value={f.corruptPercent}
        min={0}
        max={100}
        unit="%"
        onChange={(corruptPercent) => set({ corruptPercent })}
      />
      <Slider
        label="fragment"
        value={f.fragmentBytes}
        min={0}
        max={64}
        unit=" B"
        onChange={(fragmentBytes) => set({ fragmentBytes })}
      />
      <label className="number">
        <span>config write</span>
        <select
          value={f.configWrite}
          onChange={(event) => set({ configWrite: event.target.value as ConfigWriteMode })}
        >
          {WRITE_MODES.map((mode) => (
            <option key={mode}>{mode}</option>
          ))}
        </select>
      </label>
      <small>
        rx {state.board.counts.rx} · tx {state.board.counts.tx} · dropped{' '}
        {state.board.counts.dropped} · corrupted {state.board.counts.corrupted} · lights{' '}
        {state.board.lightsBits} · held config [{state.board.heldConfig.join(', ')}]
      </small>
    </section>
  )
}

export function ScenariosPanel({ state, send }: { state: VirtualBoardState; send: Send }) {
  return (
    <section className="panel">
      <h2>Scenarios</h2>
      <div className="scenarios">
        {(Object.entries(state.scenarios) as Array<[ScenarioName, string]>).map(
          ([name, description]) => (
            <button key={name} title={description} onClick={() => send({ type: 'scenario', name })}>
              {name}
            </button>
          ),
        )}
      </div>
    </section>
  )
}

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

type TrackPose = { xM: number; yM: number; headingDeg: number; pxPerM: number }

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

function drawHud(
  context: CanvasRenderingContext2D,
  pose: TrackPose,
  width: number,
  height: number,
) {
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
  context.moveTo(12, height - 14)
  context.lineTo(12 + barM * pose.pxPerM, height - 14)
  context.stroke()
  context.fillStyle = TRACK_COLORS.text
  context.font = '11px ui-sans-serif, system-ui'
  context.textAlign = 'left'
  context.fillText(`${barM} m`, 12, height - 20)
}

type TrackPoint = { xM: number; yM: number }

export function TrackPanel({ state }: { state: VirtualBoardState }) {
  const { canvas, clear } = useTrackCanvas(state)
  return (
    <section className="panel track">
      <header>
        <h2>Track</h2>
        <button onClick={clear}>Clear trail</button>
      </header>
      <canvas ref={canvas} aria-label="top-down track, heading up" />
    </section>
  )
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
      context.translate(width / 2, height * 0.62)
      context.scale(pose.pxPerM, -pose.pxPerM)
      context.rotate(headingRad)
      context.translate(-pose.xM, -pose.yM)
      drawGrid(context, pose, Math.hypot(width, height) / pose.pxPerM)
      drawTrail(context, points, pose.pxPerM)
      context.restore()
      context.save()
      context.translate(width / 2, height * 0.62)
      drawBoardIcon(context, ride.state === 1 || ride.state === 2, ride.rollDeg)
      context.restore()
      drawHud(context, pose, width, height)
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [])

  return { canvas, clear: () => (trail.current.length = 0) }
}

export function TrafficPanel({ state }: { state: VirtualBoardState }) {
  const [hidePolls, setHidePolls] = useState(true)
  const rows = state.board.traffic
    .filter((entry) => !hidePolls || !['ALLDATA', 'BMS_VALUES'].includes(entry.command))
    .slice(-24)
    .reverse()
  return (
    <section className="panel traffic">
      <header>
        <h2>Traffic</h2>
        <Toggle label="hide polls" value={hidePolls} onChange={setHidePolls} />
      </header>
      <table>
        <tbody>
          {rows.map((entry, index) => (
            <tr key={`${entry.atMs}-${index}`} className={entry.note ? 'noted' : ''}>
              <td>{new Date(entry.atMs).toLocaleTimeString()}</td>
              <td>{entry.direction === 'rx' ? '→ board' : '← board'}</td>
              <td>{entry.command}</td>
              <td>{entry.bytes || ''}</td>
              <td>{entry.note ?? ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

export function ConnectBar({ state }: { state: VirtualBoardState }) {
  const [message, setMessage] = useState<string | null>(null)
  const launch = async (target: 'android' | 'ios') => {
    const response = await fetch(`/api/launch/${target}`, { method: 'POST' })
    const body = (await response.json()) as { launched?: string[]; error?: string }
    setMessage(body.error ?? `Opened on ${body.launched?.join(', ')}`)
  }
  return (
    <div className="connect">
      <button onClick={() => void launch('android')}>Connect Android (adb)</button>
      <button onClick={() => void launch('ios')}>Connect iOS Simulator</button>
      <button
        onClick={() => void navigator.clipboard.writeText(state.links.lan ?? state.links.local)}
      >
        Copy app link
      </button>
      {message && <span>{message}</span>}
    </div>
  )
}

export function CurrentLayout() {
  const { state, online, send } = useServer()
  const controls = useRideInput(send, state)
  const { gamepad } = controls
  if (!state) return <main className="loading">Connecting to the virtual board…</main>
  return (
    <main>
      <header className="top">
        <h1>Virtual Board</h1>
        <span className={`pill ${online ? 'linked' : 'idle'}`}>
          {online ? 'server' : 'offline'}
        </span>
        <span className={`pill ${state.board.attached ? 'linked' : 'idle'}`}>
          {state.board.attached ? `app ${state.board.platform ?? ''}` : 'no app'}
        </span>
        <span className="muted">
          {state.hardware.deviceName} · {state.hardware.firmware ?? 'no firmware'} ·{' '}
          {state.hardware.refloatVersion ?? ''} · transport {String(state.hardware.transport)}
        </span>
        <ConnectBar state={state} />
      </header>
      <p className="hint">
        {gamepad ? `🎮 ${gamepad} — ` : 'Keyboard: '}
        {gamepad
          ? 'left stick or triggers = throttle, right stick = carve, A = mount, LB/RB = lift heel, B = drop link, Y = range, X = reset'
          : 'W/S throttle, A/D carve, Space mount, Q/E lift heel, L drop link, R reset. Plug in a gamepad and press a button.'}
      </p>
      <div className="grid">
        <RidePanel state={state} send={send} controls={controls} />
        <div className="column">
          <TrackPanel state={state} />
          <LinkPanel state={state} send={send} />
          <ScenariosPanel state={state} send={send} />
          <OverridesPanel state={state} send={send} />
        </div>
        <TrafficPanel state={state} />
      </div>
    </main>
  )
}
