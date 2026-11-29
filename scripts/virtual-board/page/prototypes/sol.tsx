import { useEffect, useRef, useState } from 'react'

import type { ScenarioName, VirtualBoardState } from '../../control.ts'
import { STATE_NAMES, useRideInput, useServer, useTrackCanvas } from '../app.tsx'
import {
  Counts,
  Inspector,
  RideStrip,
  RunState,
  Status,
  Telemetry,
  readouts,
} from './sol-controls.tsx'
import type { BoardProps, Readout } from './sol-controls.tsx'
import type { PrototypeVariant } from './types.ts'
import './sol.css'

const durationS = 30
const lanes = ['Drive', 'Radio', 'Board'] as const
type Lane = (typeof lanes)[number]
type Action = {
  key: string
  label: string
  lane: Lane
  description?: string
  hotkey?: string
  run?: (board: BoardProps) => void
}
type Cue = { id: number; action: string; atS: number; holdS: number }
type Observation = { atS: number; text: string }

function scenarioEntries(state: VirtualBoardState) {
  return Object.entries(state.scenarios) as [ScenarioName, string][]
}

function fireScenario(name: ScenarioName, { controls, send }: BoardProps) {
  if (name === 'reset') controls.reset()
  else send({ type: 'scenario', name })
}

const actionLabel = (name: string) =>
  name.replaceAll('-', ' ').replace(/^./, (letter) => letter.toUpperCase())

const driveActions: Action[] = [
  {
    key: 'mount',
    label: 'Step on',
    lane: 'Drive',
    run: ({ state, controls }) => {
      if (!state.input.leftPad && !state.input.rightPad) controls.toggleMount()
    },
  },
  {
    key: 'dismount',
    label: 'Step off',
    lane: 'Drive',
    run: ({ state, controls }) => {
      if (state.input.leftPad || state.input.rightPad) controls.toggleMount()
    },
  },
  { key: 'accelerate', label: 'Accelerate', lane: 'Drive', hotkey: 'KeyW' },
  { key: 'brake', label: 'Brake', lane: 'Drive', hotkey: 'KeyS' },
  { key: 'left', label: 'Carve left', lane: 'Drive', hotkey: 'KeyA' },
  { key: 'right', label: 'Carve right', lane: 'Drive', hotkey: 'KeyD' },
  { key: 'heel-left', label: 'Lift left heel', lane: 'Drive', hotkey: 'KeyQ' },
  { key: 'heel-right', label: 'Lift right heel', lane: 'Drive', hotkey: 'KeyE' },
  {
    key: 'drop-link',
    label: 'Drop link',
    lane: 'Radio',
    run: ({ send }) => send({ type: 'drop-link' }),
  },
  {
    key: 'cool-down',
    label: 'Cool down',
    lane: 'Board',
    run: ({ send }) => send({ type: 'cool-down' }),
  },
]

const firstRun: Cue[] = [
  { id: 1, action: 'mount', atS: 0, holdS: 0 },
  { id: 2, action: 'accelerate', atS: 1, holdS: 10 },
  { id: 3, action: 'flaky-link', atS: 5, holdS: 0 },
  { id: 4, action: 'drop-and-refuse', atS: 12, holdS: 0 },
]

function Trace({ state }: { state: VirtualBoardState }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const samples = useRef<number[][]>([])
  const lastMs = useRef(0)
  useEffect(() => {
    const element = canvas.current
    const context = element?.getContext('2d')
    const now = performance.now()
    if (!element || !context || now - lastMs.current < 90) return
    lastMs.current = now
    const { ride, board } = state
    const history = samples.current
    history.push([
      Math.abs(ride.speedKmh) / 65,
      ride.dutyPct / 100,
      (ride.mosfetTempC - 10) / 110,
      board.link === 'linked' ? 1 : board.link === 'connecting' ? 0.5 : 0,
    ])
    if (history.length > 130) history.shift()
    const ratio = devicePixelRatio
    const width = element.clientWidth
    const height = element.clientHeight
    if (
      element.width !== Math.round(width * ratio) ||
      element.height !== Math.round(height * ratio)
    ) {
      element.width = Math.round(width * ratio)
      element.height = Math.round(height * ratio)
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    context.clearRect(0, 0, width, height)
    const colors = ['#3155d0', '#9a4ec2', '#ba541c', '#17795d']
    for (const [channel, color] of colors.entries()) {
      context.beginPath()
      context.strokeStyle = color
      context.lineWidth = 1.6
      for (const [i, sample] of history.entries()) {
        const x = width - ((history.length - 1 - i) / 129) * width
        const y = height - 7 - Math.min(1, Math.max(0, sample[channel])) * (height - 14)
        if (i === 0) context.moveTo(x, y)
        else context.lineTo(x, y)
      }
      context.stroke()
    }
  }, [state])
  return (
    <div className="sol-trace">
      <div>
        <strong>Live signal history</strong>
        <span>
          <i />
          Speed <i />
          Duty <i />
          Controller temp <i />
          Link
        </span>
      </div>
      <canvas ref={canvas} aria-label="Recent speed, duty, temperature and link history" />
    </div>
  )
}

function CueSheet({ board, online }: { board: BoardProps; online: boolean }) {
  const { state, controls, send } = board
  const [selection, setSelection] = useState<Readout | null>(null)
  const [cues, setCues] = useState(firstRun)
  const [armed, setArmed] = useState('overheat')
  const [selected, select] = useState<number | null>(null)
  const [playhead, setPlayhead] = useState(0)
  const [running, setRunning] = useState(false)
  const [observations, setObservations] = useState<Observation[]>([])
  const nextId = useRef(5)
  const current = useRef(board)
  current.current = board

  const actions: Action[] = [
    ...driveActions,
    ...scenarioEntries(state).map(([name, description]): Action => ({
      key: name,
      label: actionLabel(name),
      description,
      lane: /link|range|handshake|write|refuse/.test(name) ? 'Radio' : 'Board',
      run: (board) => fireScenario(name, board),
    })),
  ]
  const armedAction = actions.find((action) => action.key === armed)
  const activeCue = cues.find((cue) => cue.id === selected)
  const [cueTime, setCueTime] = useState(0)
  const runActions = useRef(actions)
  runActions.current = actions
  const status = `${state.board.link} · ${STATE_NAMES[state.ride.state] ?? state.ride.state}`

  useEffect(() => {
    if (!running) return
    const events = cues
      .map((cue) => ({
        cue,
        action: runActions.current.find((action) => action.key === cue.action),
      }))
      .sort((a, b) => a.cue.atS - b.cue.atS)
    const startMs = performance.now()
    const held = new Set<string>()
    let eventIndex = 0
    let frame = 0
    let lastUiMs = -100
    const { hold } = current.current.controls
    const step = (nowMs: number) => {
      const elapsedMs = nowMs - startMs
      const atS = Math.min(durationS, elapsedMs / 1000)
      while (eventIndex < events.length && events[eventIndex].cue.atS <= atS) {
        const { action } = events[eventIndex++]
        action?.run?.(current.current)
      }
      const activeKeys = new Set(
        events.flatMap(({ cue, action }) =>
          action?.hotkey && atS >= cue.atS && atS < cue.atS + cue.holdS ? [action.hotkey] : [],
        ),
      )
      for (const key of held) {
        if (activeKeys.has(key)) continue
        hold(key, false)
        held.delete(key)
      }
      for (const key of activeKeys) {
        if (held.has(key)) continue
        hold(key, true)
        held.add(key)
      }
      if (elapsedMs - lastUiMs >= 45 || atS >= durationS) {
        setPlayhead(atS)
        lastUiMs = elapsedMs
      }
      if (atS >= durationS) setRunning(false)
      else frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => {
      cancelAnimationFrame(frame)
      for (const key of held) hold(key, false)
    }
  }, [cues, running])

  useEffect(() => {
    if (!running) return
    setObservations((entries) =>
      entries.at(-1)?.text === status ? entries : [...entries, { atS: playhead, text: status }],
    )
  }, [playhead, running, status])

  function addCue(atS: number) {
    if (!armedAction || running || !Number.isFinite(atS)) return
    const time = Math.round(Math.min(durationS - 1, Math.max(0, atS)))
    const cue = {
      id: nextId.current++,
      action: armed,
      atS: time,
      holdS: armedAction.hotkey ? Math.min(3, durationS - time) : 0,
    }
    setCues((list) => [...list, cue])
    select(cue.id)
  }

  function editCue(patch: Partial<Cue>) {
    if (!activeCue || running) return
    const next = { ...activeCue, ...patch }
    next.atS = Math.min(durationS - 1, Math.max(0, next.atS))
    if (next.holdS) next.holdS = Math.min(durationS - next.atS, Math.max(1, next.holdS))
    setCues((list) => list.map((cue) => (cue.id === next.id ? next : cue)))
  }

  const toggle = (readout: Readout) => setSelection((value) => (value === readout ? null : readout))
  return (
    <main className="sol-root sol-sheet">
      <header className="sol-masthead">
        <div>
          <small>Virtual Board</small>
          <h1>Cue Sheet</h1>
        </div>
        <Status state={state} online={online} />
        <button
          type="button"
          onClick={() => toggle('Connect')}
          aria-expanded={selection === 'Connect'}
        >
          Connect app
        </button>
      </header>
      {selection === 'Connect' && (
        <div className="sol-inspector sol-connect">
          <Inspector selection={selection} state={state} send={send} />
        </div>
      )}
      <div className="sol-sheet-meter">
        <div className="sol-speed">
          <b>{state.ride.speedKmh.toFixed(1)}</b>
          <span>km/h</span>
          <RunState ride={state.ride} />
        </div>
        <RideStrip
          {...board}
          controls={{
            ...controls,
            reset: () => {
              setRunning(false)
              setPlayhead(0)
              controls.reset()
            },
          }}
        />
      </div>
      <section className="sol-score" aria-label="Cue timeline">
        <header className="sol-score-head">
          <div className="sol-transport">
            <button
              type="button"
              className="sol-play"
              disabled={!online}
              onClick={() => {
                if (running) setRunning(false)
                else {
                  setPlayhead(0)
                  setObservations([])
                  setRunning(true)
                }
              }}
            >
              {running ? '■ Stop cues' : '▶ Play cues'}
            </button>
            <output>
              {playhead.toFixed(1).padStart(4, '0')} <small>/ {durationS}s</small>
            </output>
          </div>
          <div className="sol-score-tools">
            <button
              type="button"
              disabled={running || cues.length === 0}
              onClick={() => {
                setCues([])
                select(null)
                setPlayhead(0)
                setObservations([])
              }}
            >
              Clear cues
            </button>
            <button
              type="button"
              disabled={running}
              onClick={() => {
                setCues(firstRun)
                select(null)
                setPlayhead(0)
                setObservations([])
              }}
            >
              Load example
            </button>
          </div>
        </header>
        <div className="sol-cue-picker">
          <label>
            Action{' '}
            <select value={armed} onChange={(event) => setArmed(event.target.value)}>
              {lanes.map((lane) => (
                <optgroup label={lane} key={lane}>
                  {actions
                    .filter((action) => action.lane === lane)
                    .map((action) => (
                      <option value={action.key} key={action.key}>
                        {action.label}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
          </label>
          <label className="sol-cue-time">
            Time (s){' '}
            <input
              type="number"
              min="0"
              max="29"
              value={cueTime}
              onChange={(event) => setCueTime(Number(event.target.value))}
            />
          </label>
          <button type="button" disabled={running} onClick={() => addCue(cueTime)}>
            Add cue
          </button>
          <button
            type="button"
            title={armedAction?.description}
            disabled={!armedAction?.run || running || !online}
            onClick={() => armedAction?.run?.(board)}
          >
            Fire now
          </button>
        </div>
        <div className="sol-score-grid">
          <div className="sol-ruler">
            {[0, 5, 10, 15, 20, 25, 30].map((s) => (
              <span key={s} style={{ left: `${(s / durationS) * 100}%` }}>
                {s}s
              </span>
            ))}
          </div>
          {lanes.map((lane) => {
            const stops: number[] = []
            const laneCues = cues
              .filter((cue) => actions.find((action) => action.key === cue.action)?.lane === lane)
              .map((cue) => ({ cue, start: !cue.holdS && cue.atS >= 25 ? cue.atS - 4.5 : cue.atS }))
              .sort((a, b) => a.start - b.start)
              .map(({ cue, start }) => {
                const available = stops.findIndex((stop) => stop <= start)
                const row = available < 0 ? stops.length : available
                stops[row] = start + (cue.holdS || 4.5)
                return { cue, row }
              })
            return (
              <div className="sol-lane" key={lane} data-lane={lane}>
                <strong>{lane}</strong>
                <div
                  className="sol-lane-track"
                  style={{ minHeight: 6 + Math.max(1, stops.length) * 27 }}
                >
                  <button
                    type="button"
                    className="sol-lane-target"
                    aria-label={`Add at selected time to ${lane} lane`}
                    disabled={running || armedAction?.lane !== lane}
                    onClick={(event) => {
                      const rect = event.currentTarget.getBoundingClientRect()
                      addCue(
                        event.detail
                          ? ((event.clientX - rect.left) / rect.width) * durationS
                          : cueTime,
                      )
                    }}
                  />
                  {laneCues.map(({ cue, row }) => {
                    const label =
                      actions.find((action) => action.key === cue.action)?.label ?? cue.action
                    return (
                      <button
                        type="button"
                        className="sol-cue"
                        key={cue.id}
                        title={`${label} at ${cue.atS}s${cue.holdS ? ` for ${cue.holdS}s` : ''}`}
                        aria-pressed={cue.id === selected}
                        style={{
                          left: `${(cue.atS / durationS) * 100}%`,
                          width: cue.holdS ? `${(cue.holdS / durationS) * 100}%` : undefined,
                          top: 4 + row * 27,
                        }}
                        data-point={!cue.holdS}
                        data-late={cue.atS >= 25 && !cue.holdS}
                        data-fired={playhead > cue.atS}
                        onClick={() => select(cue.id === selected ? null : cue.id)}
                      >
                        {label}
                      </button>
                    )
                  })}
                  <span
                    className="sol-playhead"
                    style={{ left: `${(playhead / durationS) * 100}%` }}
                  />
                </div>
              </div>
            )
          })}
          <div className="sol-lane">
            <strong>Observed</strong>
            <div className="sol-observed">
              {observations.map((entry, i) => (
                <span
                  key={i}
                  title={`${entry.atS.toFixed(1)}s · ${entry.text}`}
                  style={{ left: `${(entry.atS / durationS) * 100}%` }}
                />
              ))}
              <span className="sol-playhead" style={{ left: `${(playhead / durationS) * 100}%` }} />
            </div>
          </div>
        </div>
        {activeCue ? (
          <div className="sol-cue-edit">
            <strong>{actions.find((action) => action.key === activeCue.action)?.label}</strong>
            <label>
              Start (s){' '}
              <input
                key={activeCue.id}
                type="number"
                min="0"
                max="29"
                disabled={running}
                value={activeCue.atS}
                onChange={(event) => editCue({ atS: Number(event.target.value) })}
              />
            </label>
            {activeCue.holdS > 0 && (
              <label>
                Hold (s){' '}
                <input
                  type="number"
                  min="1"
                  max={durationS - activeCue.atS}
                  disabled={running}
                  value={activeCue.holdS}
                  onChange={(event) => editCue({ holdS: Math.max(1, Number(event.target.value)) })}
                />
              </label>
            )}
            <button
              type="button"
              disabled={running}
              onClick={() => {
                setCues(cues.filter((cue) => cue.id !== activeCue.id))
                select(null)
              }}
            >
              Remove cue
            </button>
          </div>
        ) : (
          <p className="sol-note">
            {running
              ? 'Capturing run state and link changes.'
              : `Click the ${armedAction?.lane ?? 'matching'} lane to place the action. Select a cue to edit it.`}
          </p>
        )}
        {observations.length > 0 && (
          <div className="sol-observation-log">
            {observations.map((entry, i) => (
              <span key={i}>
                <b>{entry.atS.toFixed(1)}s</b> {entry.text.toLowerCase().replaceAll('_', ' ')}
              </span>
            ))}
          </div>
        )}
      </section>
      <Trace state={state} />
      <Telemetry state={state} />
      <div className="sol-inspect">
        <nav aria-label="Inspect Virtual Board">
          {readouts
            .filter((item) => item !== 'Connect')
            .map((item) => (
              <button
                type="button"
                key={item}
                aria-expanded={selection === item}
                onClick={() => toggle(item)}
              >
                {item}
              </button>
            ))}
          <Counts state={state} />
        </nav>
        {selection && selection !== 'Connect' && (
          <div className="sol-inspector">
            <Inspector selection={selection} state={state} send={send} />
          </div>
        )}
      </div>
    </main>
  )
}

type Pedal = {
  label: string
  glyph: string
  value: string
  engaged: boolean
  stomp: () => void
  bank: Readout
}

function SignalDeck({ board, online }: { board: BoardProps; online: boolean }) {
  const { state, send } = board
  const { ride, settings, overrides, board: status } = state
  const { faults } = status
  const [selection, setSelection] = useState<Readout | null>(null)
  const [preset, setPreset] = useState<ScenarioName>('flaky-link')
  const { canvas } = useTrackCanvas(state)
  const show = (item: Readout) => setSelection((value) => (value === item ? null : item))
  const lag = Boolean(faults.latencyMs || faults.jitterMs)
  const damage = Boolean(faults.dropPercent || faults.corruptPercent || faults.fragmentBytes)
  const rough = Boolean(overrides.bumpsDeg || overrides.imuNoiseDeg)
  const pedals: Pedal[] = [
    {
      label: 'Lag',
      glyph: '≋',
      value: `${faults.latencyMs} + ${faults.jitterMs} ms`,
      engaged: lag,
      bank: 'Radio',
      stomp: () =>
        send({ type: 'faults', faults: { latencyMs: lag ? 0 : 100, jitterMs: lag ? 0 : 70 } }),
    },
    {
      label: 'Packet damage',
      glyph: '⌁',
      value: `${faults.dropPercent}% loss · ${faults.corruptPercent}% CRC · ${faults.fragmentBytes} B`,
      engaged: damage,
      bank: 'Radio',
      stomp: () =>
        send({
          type: 'faults',
          faults: {
            dropPercent: damage ? 0 : 10,
            corruptPercent: damage ? 0 : 3,
            fragmentBytes: damage ? 0 : 20,
          },
        }),
    },
    {
      label: 'Range cut',
      glyph: '⊘',
      value: faults.inRange ? 'In range' : 'Out of range',
      engaged: !faults.inRange,
      bank: 'Radio',
      stomp: () => send({ type: 'faults', faults: { inRange: !faults.inRange } }),
    },
    {
      label: 'Write trap',
      glyph: '↯',
      value: faults.configWrite,
      engaged: faults.configWrite !== 'ack',
      bank: 'Radio',
      stomp: () =>
        send({
          type: 'faults',
          faults: { configWrite: faults.configWrite === 'ack' ? 'timeout' : 'ack' },
        }),
    },
    {
      label: 'Heat',
      glyph: '♨',
      value: `×${settings.heatMultiplier} · ESC ${ride.mosfetTempC.toFixed(0)}°C`,
      engaged: settings.heatMultiplier > 1,
      bank: 'Thermal',
      stomp: () =>
        send({
          type: 'settings',
          settings: { heatMultiplier: settings.heatMultiplier > 1 ? 1 : 25 },
        }),
    },
    {
      label: 'Weak cell',
      glyph: '▥',
      value:
        overrides.weakCell === null
          ? 'No weak cell'
          : `Cell ${overrides.weakCell + 1} · ${overrides.weakCellSagMv} mV`,
      engaged: overrides.weakCell !== null,
      bank: 'Pack',
      stomp: () =>
        send({
          type: 'overrides',
          overrides: {
            weakCell: overrides.weakCell === null ? 3 : null,
            weakCellSagMv: overrides.weakCellSagMv || 180,
          },
        }),
    },
    {
      label: 'Charger',
      glyph: 'ϟ',
      value: `${settings.chargerA} A · ${Math.round(ride.soc * 100)}% SoC`,
      engaged: settings.chargerA > 0,
      bank: 'Pack',
      stomp: () => send({ type: 'settings', settings: { chargerA: settings.chargerA ? 0 : 4 } }),
    },
    {
      label: 'Rough road',
      glyph: '∿',
      value: `${overrides.bumpsDeg}° bumps · ${overrides.imuNoiseDeg}° noise`,
      engaged: rough,
      bank: 'Terrain',
      stomp: () =>
        send({
          type: 'overrides',
          overrides: { bumpsDeg: rough ? 0 : 6, imuNoiseDeg: rough ? 0 : 0.4 },
        }),
    },
  ]

  return (
    <main className="sol-root sol-deck">
      <header className="sol-masthead">
        <div>
          <small>Virtual Board</small>
          <h1>Signal Deck</h1>
        </div>
        <Status state={state} online={online} />
        <button
          type="button"
          onClick={() => show('Connect')}
          aria-expanded={selection === 'Connect'}
        >
          Connect app
        </button>
      </header>
      {selection === 'Connect' && (
        <div className="sol-inspector sol-connect">
          <Inspector selection={selection} state={state} send={send} />
        </div>
      )}
      <section className="sol-bridge" aria-label="Signal chain">
        <div>
          <small>APP</small>
          <b>{status.platform ?? 'Waiting'}</b>
        </div>
        <span data-on={status.attached} aria-hidden="true" />
        <div>
          <small>RADIO</small>
          <b>{status.link}</b>
        </div>
        <span data-on={status.link === 'linked'} aria-hidden="true" />
        <div>
          <small>CONTROLLER</small>
          <b>{state.hardware.deviceName}</b>
        </div>
        <span data-on={faults.bmsEnabled} aria-hidden="true" />
        <div>
          <small>PACK</small>
          <b>{faults.bmsEnabled ? `${ride.batteryVoltageV.toFixed(1)} V` : 'BMS off'}</b>
        </div>
      </section>
      <div className="sol-deck-live">
        <div className="sol-speed">
          <b>{ride.speedKmh.toFixed(1)}</b>
          <span>km/h</span>
          <RunState ride={ride} />
        </div>
        <canvas ref={canvas} aria-label="Live ride track" />
        <RideStrip {...board} />
      </div>
      <div className="sol-preset">
        <label>
          Scenario{' '}
          <select
            value={preset}
            onChange={(event) => setPreset(event.target.value as ScenarioName)}
          >
            {scenarioEntries(state).map(([name]) => (
              <option key={name} value={name}>
                {actionLabel(name)}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          disabled={!online}
          title={state.scenarios[preset]}
          onClick={() => fireScenario(preset, board)}
        >
          Fire scenario
        </button>
        <button type="button" onClick={() => send({ type: 'drop-link' })}>
          Drop link
        </button>
        <button type="button" onClick={() => send({ type: 'cool-down' })}>
          Cool down
        </button>
      </div>
      <section className="sol-rack" aria-label="Fault pedals">
        {pedals.map((pedal) => (
          <div
            className="sol-pedal"
            data-on={pedal.engaged}
            data-bank={pedal.bank}
            key={pedal.label}
          >
            <button
              type="button"
              className="sol-stomp"
              disabled={!online}
              aria-pressed={pedal.engaged}
              onClick={pedal.stomp}
              aria-label={pedal.label}
            >
              <span className="sol-pedal-led" />
              <span className="sol-pedal-glyph" aria-hidden="true">
                {pedal.glyph}
              </span>
              <b>{pedal.label}</b>
              <span className="sol-pedal-value">{pedal.value}</span>
            </button>
            <button
              type="button"
              className="sol-tune"
              onClick={() => show(pedal.bank)}
              aria-label={`Tune ${pedal.label}`}
              aria-expanded={selection === pedal.bank}
            >
              Tune ↗
            </button>
          </div>
        ))}
      </section>
      <div className="sol-inspect">
        <nav aria-label="Inspect Virtual Board">
          {readouts
            .filter((item) => item !== 'Connect')
            .map((item) => (
              <button
                type="button"
                key={item}
                aria-expanded={selection === item}
                onClick={() => show(item)}
              >
                {item}
              </button>
            ))}
          <Counts state={state} />
        </nav>
        {selection && selection !== 'Connect' && (
          <div className="sol-inspector">
            <Inspector selection={selection} state={state} send={send} />
          </div>
        )}
      </div>
      <Telemetry state={state} />
    </main>
  )
}

function Sol({ deck = false }: { deck?: boolean }) {
  const { state, online, send } = useServer()
  const controls = useRideInput(send, state)
  if (!state) return <main className="sol-root sol-loading">Connecting to Virtual Board…</main>
  const board = { state, send, controls }
  return deck ? (
    <SignalDeck board={board} online={online} />
  ) : (
    <CueSheet board={board} online={online} />
  )
}

export const VARIANTS: PrototypeVariant[] = [
  { key: 'S1', name: 'Cue Sheet', Component: Sol },
  { key: 'S2', name: 'Signal Deck', Component: () => <Sol deck /> },
]
