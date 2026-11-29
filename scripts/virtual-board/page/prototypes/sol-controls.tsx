import { useState } from 'react'

import type { VirtualBoardState } from '../../control.ts'
import { ConnectBar, STATE_NAMES, WRITE_MODES } from '../app.tsx'
import type { RideControls, Send } from '../app.tsx'

export type Bank = 'Radio' | 'Pack' | 'Thermal' | 'Terrain'
export type Readout = Bank | 'Traffic' | 'Connect'
export type BoardProps = { state: VirtualBoardState; send: Send; controls: RideControls }

export function Status({ state, online }: { state: VirtualBoardState; online: boolean }) {
  return (
    <div className="sol-status">
      <span data-on={online}>{online ? 'Server online' : 'Server offline'}</span>
      <span data-on={state.board.link === 'linked'}>
        {state.board.attached
          ? [state.board.platform ?? 'App', state.board.link].join(' · ')
          : 'No app attached'}
      </span>
    </div>
  )
}

export function RunState({ ride }: { ride: VirtualBoardState['ride'] }) {
  const fault = ride.state < 0 || ride.state >= 6
  return (
    <span className="sol-runstate" data-fault={fault}>
      {(STATE_NAMES[ride.state] ?? `State ${ride.state}`).replaceAll('_', ' ').toLowerCase()}
    </span>
  )
}

const keys = [
  ['KeyW', '↑', 'Accelerate'],
  ['KeyS', '↓', 'Brake'],
  ['KeyA', '←', 'Carve left'],
  ['KeyD', '→', 'Carve right'],
  ['KeyQ', 'Q', 'Lift left heel'],
  ['KeyE', 'E', 'Lift right heel'],
] as const

export function RideStrip({ state, controls, send }: BoardProps) {
  const { input, ride } = state
  const mounted = input.leftPad || input.rightPad
  const pressed = [
    input.throttle > 0,
    input.throttle < 0,
    input.carve < 0,
    input.carve > 0,
    mounted && !input.leftPad,
    mounted && !input.rightPad,
  ]
  return (
    <div className="sol-ride-strip">
      <button type="button" onClick={controls.toggleMount}>
        {mounted ? 'Step off' : 'Step on'}
      </button>
      <div className="sol-ride-keys" aria-label="Ride controls">
        {keys.map(([code, glyph, label], i) => {
          const release = () => controls.hold(code, false)
          return (
            <button
              type="button"
              key={code}
              data-on={pressed[i]}
              title={label}
              aria-label={label}
              onPointerDown={(event) => {
                event.preventDefault()
                event.currentTarget.setPointerCapture(event.pointerId)
                controls.hold(code, true)
              }}
              onPointerUp={release}
              onPointerCancel={release}
              onLostPointerCapture={release}
            >
              {glyph}
            </button>
          )
        })}
      </div>
      <button
        type="button"
        onClick={() => send({ type: 'mode', mode: ride.mode === 'live' ? 'replay' : 'live' })}
      >
        {ride.mode === 'live' ? 'Live ride' : 'Fixture replay'}
        {ride.mode === 'replay' &&
          ` ${(ride.replayPositionMs / 1000).toFixed(0)}/${(ride.replayDurationMs / 1000).toFixed(0)}s`}
      </button>
      <button type="button" onClick={controls.reset}>
        Reset board
      </button>
      <small>{controls.gamepad ?? 'WASD · Q/E heels · Space mount · L drop · R reset'}</small>
    </div>
  )
}

export function Telemetry({ state }: { state: VirtualBoardState }) {
  const { ride, input } = state
  const values = [
    ['Pitch', `${ride.pitchDeg.toFixed(1)}°`],
    ['Roll', `${ride.rollDeg.toFixed(1)}°`],
    ['Duty', `${ride.dutyPct.toFixed(0)}%`],
    ['Motor current', `${ride.motorCurrentA.toFixed(1)} A`],
    ['Pack current', `${ride.batteryCurrentA.toFixed(1)} A`],
    ['Pack voltage', `${ride.batteryVoltageV.toFixed(1)} V`],
    ['SoC', `${Math.round(ride.soc * 100)}%`],
    ['Controller', `${ride.mosfetTempC.toFixed(0)} °C`],
    ['Motor', `${ride.motorTempC.toFixed(0)} °C`],
    ['Odometer', `${ride.odometerKm.toFixed(3)} km`],
    ['Heading', `${ride.headingDeg.toFixed(0)}°`],
    [
      'Footpads',
      ride.mode === 'live'
        ? [input.leftPad ? 'L' : '–', input.rightPad ? 'R' : '–'].join(' / ')
        : (['Off', 'Half', 'Both'][ride.switchState] ?? String(ride.switchState)),
    ],
  ]
  return (
    <dl className="sol-telemetry">
      {values.map(([key, value]) => (
        <div key={key}>
          <dt>{key}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function Numeric({
  label,
  value,
  min,
  max,
  step = 1,
  nullable,
  change,
}: {
  label: string
  value: number | null
  min: number
  max: number
  step?: number
  nullable?: boolean
  change: (value: number | null) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <label className="sol-number">
      {label}
      <input
        type="number"
        value={draft ?? value ?? ''}
        min={min}
        max={max}
        step={step}
        placeholder={nullable ? 'Off' : undefined}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
        }}
        onBlur={() => {
          if (draft === '') {
            if (nullable) change(null)
          } else if (draft !== null && Number.isFinite(Number(draft))) {
            const number = step === 1 ? Math.round(Number(draft)) : Number(draft)
            change(Math.min(max, Math.max(min, number)))
          }
          setDraft(null)
        }}
      />
    </label>
  )
}

export function BankSettings({
  bank,
  state,
  send,
}: {
  bank: Bank
  state: VirtualBoardState
  send: Send
}) {
  const {
    settings,
    ride,
    overrides,
    board: { faults },
  } = state
  if (bank === 'Radio') {
    const fields = [
      ['refuseConnects', 'Refuse next connects', 0, 100],
      ['handshakeDelayMs', 'Handshake delay (ms)', 0, 30000],
      ['latencyMs', 'Latency (ms)', 0, 10000],
      ['jitterMs', 'Jitter (ms)', 0, 10000],
      ['dropPercent', 'Loss (%)', 0, 100],
      ['corruptPercent', 'CRC corruption (%)', 0, 100],
      ['fragmentBytes', 'Fragment size (bytes)', 0, 4096],
    ] as const
    return (
      <>
        <div className="sol-switch-row">
          <button
            type="button"
            aria-pressed={faults.inRange}
            onClick={() => send({ type: 'faults', faults: { inRange: !faults.inRange } })}
          >
            {faults.inRange ? 'In range' : 'Out of range'}
          </button>
          <button type="button" onClick={() => send({ type: 'drop-link' })}>
            Drop link
          </button>
        </div>
        <div className="sol-fields">
          {fields.map(([key, label, min, max]) => (
            <Numeric
              key={key}
              label={label}
              value={faults[key]}
              min={min}
              max={max}
              change={(value) => send({ type: 'faults', faults: { [key]: value ?? 0 } })}
            />
          ))}
          <label className="sol-number">
            Next config write
            <select
              value={faults.configWrite}
              onChange={(event) => {
                const configWrite = WRITE_MODES.find((mode) => mode === event.target.value)
                if (configWrite) send({ type: 'faults', faults: { configWrite } })
              }}
            >
              {WRITE_MODES.map((mode) => (
                <option key={mode}>{mode}</option>
              ))}
            </select>
          </label>
        </div>
        <p className="sol-note">
          Lights bits {state.board.lightsBits} · Held config{' '}
          {state.board.heldConfig.join(', ') || 'none'}
        </p>
      </>
    )
  }

  if (bank === 'Pack') {
    const fields = [
      ['chargerA', 'Charger (A, 0 unplugged)', 0, 30, 0.5],
      ['cells', 'Cells in series', 10, 30, 1],
      ['capacityAh', 'Capacity (Ah)', 2, 50, 0.1],
      ['riderKg', 'Rider (kg)', 20, 200, 0.1],
    ] as const
    return (
      <>
        <button
          type="button"
          aria-pressed={faults.bmsEnabled}
          onClick={() => send({ type: 'faults', faults: { bmsEnabled: !faults.bmsEnabled } })}
        >
          BMS {faults.bmsEnabled ? 'present' : 'absent'}
        </button>
        <div className="sol-fields">
          <Numeric
            label="Set SoC (%)"
            value={Math.round(ride.soc * 100)}
            min={0}
            max={100}
            change={(value) => send({ type: 'soc', soc: (value ?? 0) / 100 })}
          />
          {fields.map(([key, label, min, max, step]) => (
            <Numeric
              key={key}
              label={label}
              value={settings[key]}
              min={min}
              max={max}
              step={step}
              change={(value) => send({ type: 'settings', settings: { [key]: value } })}
            />
          ))}
          <Numeric
            label="Weak cell #"
            nullable
            value={overrides.weakCell === null ? null : overrides.weakCell + 1}
            min={1}
            max={settings.cells}
            change={(value) =>
              send({
                type: 'overrides',
                overrides: { weakCell: value === null ? null : value - 1 },
              })
            }
          />
          <Numeric
            label="Weak cell sag (mV)"
            value={overrides.weakCellSagMv}
            min={0}
            max={2000}
            change={(value) =>
              send({ type: 'overrides', overrides: { weakCellSagMv: value ?? 0 } })
            }
          />
        </div>
        <div className="sol-cells" aria-label="Cell voltages">
          {ride.cellVoltages.map((voltage, i) => (
            <button
              type="button"
              key={i}
              aria-pressed={i === overrides.weakCell}
              title={`Toggle weak cell ${i + 1}`}
              onClick={() =>
                send({
                  type: 'overrides',
                  overrides: {
                    weakCell: i === overrides.weakCell ? null : i,
                    weakCellSagMv: overrides.weakCellSagMv || 180,
                  },
                })
              }
            >
              <small>{String(i + 1).padStart(2, '0')}</small> {voltage.toFixed(3)} V
            </button>
          ))}
        </div>
      </>
    )
  }

  if (bank === 'Thermal') {
    return (
      <>
        <button type="button" onClick={() => send({ type: 'cool-down' })}>
          Cool down
        </button>
        <div className="sol-fields">
          <Numeric
            label="Heat multiplier"
            value={settings.heatMultiplier}
            min={1}
            max={50}
            change={(value) => send({ type: 'settings', settings: { heatMultiplier: value ?? 1 } })}
          />
          <Numeric
            label="Ambient (°C)"
            value={settings.ambientC}
            min={-30}
            max={70}
            change={(value) => send({ type: 'settings', settings: { ambientC: value ?? 20 } })}
          />
          <Numeric
            label="Controller offset (°C)"
            value={overrides.mosfetTempOffsetC}
            min={0}
            max={120}
            change={(value) =>
              send({ type: 'overrides', overrides: { mosfetTempOffsetC: value ?? 0 } })
            }
          />
          <Numeric
            label="Motor offset (°C)"
            value={overrides.motorTempOffsetC}
            min={0}
            max={120}
            change={(value) =>
              send({ type: 'overrides', overrides: { motorTempOffsetC: value ?? 0 } })
            }
          />
        </div>
      </>
    )
  }

  const fields = [
    ['bumpsDeg', 'Bumps (°)', 0, 15, 0.5, false],
    ['imuNoiseDeg', 'IMU noise (°)', 0, 5, 0.1, false],
    ['pitchDeg', 'Fixed pitch (°)', -180, 180, 0.1, true],
    ['rollDeg', 'Fixed roll (°)', -180, 180, 0.1, true],
    ['faultCode', 'Refloat fault code', 0, 15, 1, true],
  ] as const
  return (
    <div className="sol-fields">
      <Numeric
        label="Slope (%)"
        value={settings.slopePct}
        min={-30}
        max={30}
        step={0.1}
        change={(value) => send({ type: 'settings', settings: { slopePct: value ?? 0 } })}
      />
      {fields.map(([key, label, min, max, step, nullable]) => (
        <Numeric
          key={key}
          label={label}
          value={overrides[key]}
          min={min}
          max={max}
          step={step}
          nullable={nullable}
          change={(value) =>
            send({ type: 'overrides', overrides: { [key]: nullable ? value : (value ?? 0) } })
          }
        />
      ))}
    </div>
  )
}

export function Counts({ state }: { state: VirtualBoardState }) {
  const { counts } = state.board
  return (
    <span className="sol-counts">
      RX {counts.rx} · TX {counts.tx} · {counts.dropped} dropped · {counts.corrupted} corrupt
    </span>
  )
}

export function Inspector({
  selection,
  state,
  send,
}: {
  selection: Readout
  state: VirtualBoardState
  send: Send
}) {
  const [hidePolls, setHidePolls] = useState(true)
  if (selection === 'Connect') {
    const { hardware } = state
    return (
      <>
        <p className="sol-note">
          {hardware.deviceName} · {hardware.deviceId} · FW {hardware.firmware ?? '—'} · Refloat{' '}
          {hardware.refloatVersion ?? '—'} ·{' '}
          {hardware.transport === 'direct' ? 'Direct' : `CAN ${hardware.transport}`} ·{' '}
          {state.recording}
        </p>
        <ConnectBar state={state} />
      </>
    )
  }
  if (selection === 'Traffic') {
    const entries = state.board.traffic
      .filter(({ command }) => !hidePolls || !['ALLDATA', 'BMS_VALUES'].includes(command))
      .slice(-36)
      .reverse()
    return (
      <>
        <div className="sol-switch-row">
          <Counts state={state} />
          <label>
            <input
              type="checkbox"
              checked={hidePolls}
              onChange={(event) => setHidePolls(event.target.checked)}
            />{' '}
            Hide polls
          </label>
        </div>
        <div className="sol-log">
          {entries.length ? (
            <table>
              <tbody>
                {entries.map((entry, i) => (
                  <tr key={`${entry.atMs}-${i}`}>
                    <td>{new Date(entry.atMs).toLocaleTimeString()}</td>
                    <td>{entry.direction === 'rx' ? 'RX' : 'TX'}</td>
                    <td>{entry.command}</td>
                    <td>{entry.bytes} B</td>
                    <td>{entry.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="sol-note">No matching traffic</p>
          )}
        </div>
      </>
    )
  }
  return <BankSettings key={selection} bank={selection} state={state} send={send} />
}

export const readouts: Readout[] = ['Radio', 'Pack', 'Thermal', 'Terrain', 'Traffic', 'Connect']
