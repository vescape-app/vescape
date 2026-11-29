import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'

import type { ConfigWriteMode, Faults } from '../board.ts'
import type { Control, ScenarioName, VirtualBoardState } from '../control.ts'
import type { RideInput, RideOverrides, RideSettings } from '../ride.ts'

type Send = (control: Control) => void

const STATE_NAMES: Record<number, string> = {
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

const WRITE_MODES: ConfigWriteMode[] = [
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

type RideControls = {
  gamepad: string | null
  hold: (code: string, down: boolean) => void
  toggleMount: () => void
  reset: () => void
}

function isTyping(target: EventTarget | null): boolean {
  if (target instanceof HTMLSelectElement) return true
  return target instanceof HTMLInputElement && target.type !== 'range' && target.type !== 'checkbox'
}

function useServer(): { state: VirtualBoardState | null; online: boolean; send: Send } {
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

function useRideInput(send: Send, state: VirtualBoardState | null): RideControls {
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

function HoldButton(props: {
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

function ridePrompt(state: VirtualBoardState, mounted: boolean): string {
  const { ride } = state
  if (!mounted) return 'No rider on the board. Step on with Space or the button, then hold W.'
  if (ride.state === 8 || ride.state === 9)
    return 'Footpad fault: you stepped off at speed. Step off and on again to re-engage.'
  if (Math.abs(ride.speedKmh) < 1)
    return 'Engaged. Hold W or ▲ to ride, S or ▼ to brake, A/D or ◀ ▶ to carve.'
  if (ride.state === 2) return 'Tiltback: duty is past 80%. Ease off.'
  return 'Riding. Q/E lift a heel, L drops the link, Space steps off.'
}

function DrivePad({ state, controls }: { state: VirtualBoardState; controls: RideControls }) {
  const { input } = state
  const mounted = input.leftPad && input.rightPad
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

function Slider(props: {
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

function Toggle(props: { label: string; value: boolean; onChange: (value: boolean) => void }) {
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

function Stat(props: { label: string; value: string; tone?: 'warn' | 'bad' }) {
  return (
    <div className={`stat ${props.tone ?? ''}`}>
      <span>{props.label}</span>
      <b>{props.value}</b>
    </div>
  )
}

function Board(props: { pitchDeg: number; rollDeg: number; speedKmh: number }) {
  return (
    <div className="board-views">
      <svg viewBox="-110 -60 220 120" aria-label="side view">
        <line x1="-110" y1="40" x2="110" y2="40" className="ground" />
        <g transform={`rotate(${-props.pitchDeg} 0 20)`}>
          <rect x="-90" y="8" width="180" height="10" rx="4" className="deck" />
          <circle cx="0" cy="20" r="20" className="tire" />
          <circle
            cx="0"
            cy="20"
            r="6"
            className="hub"
            transform={`rotate(${props.speedKmh * 40} 0 20)`}
          />
        </g>
        <text x="-104" y="-44">
          pitch {props.pitchDeg.toFixed(1)}°
        </text>
      </svg>
      <svg viewBox="-60 -60 120 120" aria-label="front view">
        <line x1="-60" y1="40" x2="60" y2="40" className="ground" />
        <g transform={`rotate(${props.rollDeg} 0 40)`}>
          <rect x="-14" y="0" width="28" height="40" rx="10" className="tire" />
          <rect x="-34" y="-6" width="68" height="8" rx="3" className="deck" />
        </g>
        <text x="-54" y="-44">
          roll {props.rollDeg.toFixed(1)}°
        </text>
      </svg>
    </div>
  )
}

function Cells(props: { voltages: number[]; weakCell: number | null }) {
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

function RidePanel({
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
      <Board pitchDeg={ride.pitchDeg} rollDeg={ride.rollDeg} speedKmh={ride.speedKmh} />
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
          label="SoC"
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
      </div>
    </section>
  )
}

function NumberField(props: {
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

function OverridesPanel({ state, send }: { state: VirtualBoardState; send: Send }) {
  const o = state.overrides
  const set = (overrides: Partial<RideOverrides>) => send({ type: 'overrides', overrides })
  return (
    <section className="panel">
      <h2>Overrides</h2>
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

function LinkPanel({ state, send }: { state: VirtualBoardState; send: Send }) {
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

function ScenariosPanel({ state, send }: { state: VirtualBoardState; send: Send }) {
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

function TrafficPanel({ state }: { state: VirtualBoardState }) {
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

function ConnectBar({ state }: { state: VirtualBoardState }) {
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

function App() {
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
          <LinkPanel state={state} send={send} />
          <ScenariosPanel state={state} send={send} />
          <OverridesPanel state={state} send={send} />
        </div>
        <TrafficPanel state={state} />
      </div>
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
