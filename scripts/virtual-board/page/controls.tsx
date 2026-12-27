import { useEffect, useRef, useState } from 'react'

import { DASH } from '../../../src/helpers/format.ts'
import type { BackendStatus, ConfigWriteMode, Faults } from '../board.ts'
import type { AndroidPhone, ScenarioName, VirtualBoardState } from '../control.ts'
import type { WorldControl, WorldGpsMode } from '../world.ts'
import type { RideOverrides, RideSettings } from '../ride.ts'
import { RUN_STATE_NAMES, clamp } from '../ride.ts'
import {
  copyAppLink,
  launchApp,
  listAndroidPhones,
  type RideControls,
  type Send,
} from './session.ts'

function cleanText(value: string | null | undefined, fallback = DASH): string {
  if (!value) return fallback
  const cleaned = value
    // oxlint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return cleaned || fallback
}

export function describeBackend(backend: BackendStatus): string {
  if (backend.kind === 'fixture') {
    const held = backend.heldConfig.length ? ` · held [${backend.heldConfig.join(', ')}]` : ''
    return `fixture ${backend.recording} · lights 0x${backend.lightsBits.toString(16)}${held}`
  }
  const write = backend.lastConfigWrite ? ` · last write ${backend.lastConfigWrite}` : ''
  const error = backend.error ? ` · ${backend.error.split('\n')[0]}` : ''
  return `VESC ${backend.vesc} × ${backend.refloat} · ${backend.state}${write}${error}`
}

export function tempTone(value: number, warn: number, bad: number): 'ok' | 'warn' | 'bad' {
  return value >= bad ? 'bad' : value >= warn ? 'warn' : 'ok'
}

export function stateLabel(stateCode: number): string {
  return RUN_STATE_NAMES[stateCode] ?? String(stateCode)
}

export function isEngaged(stateCode: number): boolean {
  return stateCode === 1 || stateCode === 2
}

export function isFaultState(stateCode: number): boolean {
  return stateCode < 0 || stateCode >= 6
}

export const WRITE_MODE_SHORT: Record<ConfigWriteMode, string> = {
  ack: 'ACK',
  timeout: 'TIMEOUT',
  'ack-not-applied': 'NO-APPLY',
  'applied-ack-lost': 'ACK-LOST',
  'drop-link': 'DROP',
}

const SCENARIO_GROUPS: { title: string; keys: ScenarioName[] }[] = [
  {
    title: 'Hardware & Ride',
    keys: ['reset', 'overheat', 'weak-cell', 'rough-road', 'charging'],
  },
  {
    title: 'RF & Link',
    keys: ['flaky-link', 'drop-and-refuse', 'out-of-range', 'slow-handshake'],
  },
  {
    title: 'Config Writes',
    keys: ['write-timeout', 'write-unapplied', 'write-ack-lost', 'write-drop-link'],
  },
]

function ScrubNumber(props: {
  label: string
  value: number | null
  min: number
  max: number
  step?: number
  unit?: string
  nullable?: boolean
  tone?: 'ok' | 'warn' | 'bad' | 'accent' | 'cyan'
  onChange: (value: number | null) => void
}) {
  const step = props.step ?? 1
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const drag = useRef<{ startX: number; startVal: number; moved: boolean } | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (editing) inputRef.current?.select()
  }, [editing])

  const decimals = step < 1 ? Math.max(1, String(step).split('.')[1]?.length ?? 1) : 0
  const round = (n: number) => Number(clamp(n, props.min, props.max).toFixed(decimals))

  const commit = () => {
    setEditing(false)
    const trimmed = draft.trim()
    if (trimmed === '') {
      if (props.nullable) props.onChange(null)
      return
    }
    const parsed = Number(trimmed)
    if (Number.isFinite(parsed)) props.onChange(round(parsed))
  }

  const nudge = (dir: number) => {
    const base = props.value ?? (props.min <= 0 && props.max >= 0 ? 0 : props.min)
    props.onChange(round(base + dir * step))
  }

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (editing || event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const base = props.value ?? (props.min <= 0 && props.max >= 0 ? 0 : props.min)
    drag.current = { startX: event.clientX, startVal: base, moved: false }
  }

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const active = drag.current
    if (!active) return
    const dx = event.clientX - active.startX
    if (Math.abs(dx) > 3) active.moved = true
    if (!active.moved) return
    const pxPerStep = props.max - props.min > 100 ? 3 : 8
    const delta = Math.round(dx / pxPerStep) * step
    props.onChange(round(active.startVal + delta))
  }

  const onPointerUp = () => {
    const active = drag.current
    drag.current = null
    if (active && !active.moved) {
      setDraft(props.value == null ? '' : String(props.value))
      setEditing(true)
    }
  }

  const display =
    props.value == null
      ? 'off'
      : `${decimals > 0 ? props.value.toFixed(decimals) : props.value}${props.unit ?? ''}`

  return (
    <div className={`vb-scrub ${props.tone ? `vb-tone-${props.tone}` : ''}`}>
      <span className="vb-scrub-label">{props.label}</span>
      <div className="vb-scrub-ctrl">
        <button
          type="button"
          className="vb-scrub-btn"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => nudge(-1)}
          aria-label={`Decrease ${props.label}`}
        >
          −
        </button>
        {editing ? (
          <input
            ref={inputRef}
            className="vb-scrub-input"
            type="number"
            step={step}
            value={draft}
            placeholder={props.nullable ? 'off' : String(props.min)}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit()
              if (e.key === 'Escape') setEditing(false)
            }}
          />
        ) : (
          <div
            className="vb-scrub-val"
            title="Drag horizontally to scrub, click to type"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={() => {
              drag.current = null
            }}
          >
            {display}
          </div>
        )}
        <button
          type="button"
          className="vb-scrub-btn"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => nudge(1)}
          aria-label={`Increase ${props.label}`}
        >
          +
        </button>
        {props.nullable && props.value != null && (
          <button
            type="button"
            className="vb-scrub-clear"
            title="Clear override"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => props.onChange(null)}
          >
            ×
          </button>
        )}
      </div>
    </div>
  )
}

export function ConnectPopover(props: {
  state: VirtualBoardState
  online: boolean
  onClose: () => void
}) {
  const { state, online } = props
  const [status, setStatus] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [phones, setPhones] = useState<AndroidPhone[] | null>(null)

  const refreshPhones = () => {
    setPhones(null)
    listAndroidPhones().then(setPhones, (error: unknown) => {
      setPhones([])
      setStatus(String(error))
    })
  }

  useEffect(refreshPhones, [])

  const launch = (target: 'android' | 'ios', phone?: AndroidPhone) => {
    setStatus(`Launching ${phone?.name ?? target}…`)
    launchApp(target, phone?.serial).then(setStatus, (error: unknown) => setStatus(String(error)))
  }

  const copyLink = () =>
    copyAppLink(state).then(
      (message) => {
        setCopied(true)
        setStatus(message)
        setTimeout(() => setCopied(false), 1800)
      },
      () => setStatus(state.links.lan ?? state.links.local),
    )

  return (
    <div className="vb-popover vb-connect-pop" onMouseDown={(e) => e.stopPropagation()}>
      <div className="vb-pop-head">
        <strong>Connection & Hardware</strong>
        <button type="button" className="vb-icon-x" onClick={props.onClose}>
          ×
        </button>
      </div>
      <div className="vb-id-grid">
        <div>
          <span>Server</span>
          <b className={online ? 'vb-c-ok' : 'vb-c-bad'}>{online ? 'online' : 'offline'}</b>
        </div>
        <div>
          <span>App</span>
          <b className={state.board.attached ? 'vb-c-ok' : 'vb-c-muted'}>
            {state.board.attached
              ? `${state.board.platform ?? 'attached'} (${state.board.link})`
              : 'not attached'}
          </b>
        </div>
        <div>
          <span>Board</span>
          <b>{state.hardware.deviceName}</b>
        </div>
        <div>
          <span>Firmware</span>
          <b>
            {cleanText(state.hardware.firmware)} · {cleanText(state.hardware.refloatVersion)}
          </b>
        </div>
        <div>
          <span>Transport</span>
          <b>{String(state.hardware.transport)}</b>
        </div>
        <div>
          <span>Source</span>
          <b>{describeBackend(state.board.backend)}</b>
        </div>
      </div>
      <div className="vb-phone-list">
        <div className="vb-phone-head">
          <span>Android (adb)</span>
          <button
            type="button"
            className="vb-btn vb-btn-small"
            onMouseDown={(e) => e.preventDefault()}
            onClick={refreshPhones}
          >
            Refresh
          </button>
        </div>
        {phones == null && <div className="vb-phone-empty">Looking for phones…</div>}
        {phones?.length === 0 && <div className="vb-phone-empty">No phone attached</div>}
        {phones?.map((phone) => (
          <button
            key={phone.serial}
            type="button"
            className="vb-btn vb-phone"
            disabled={!phone.app}
            title={phone.serial}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void launch('android', phone)}
          >
            <b>{phone.name}</b>
            <span className={phone.app && !phone.debuggable ? 'vb-c-warn' : 'vb-c-muted'}>
              {!phone.app
                ? 'no Vescape app'
                : phone.debuggable
                  ? phone.app
                  : `${phone.app} · not a debug build`}
            </span>
          </button>
        ))}
      </div>
      <div className="vb-action-row">
        <button
          type="button"
          className="vb-btn"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void launch('ios')}
        >
          Connect iOS Sim
        </button>
        <button
          type="button"
          className="vb-btn"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void copyLink()}
        >
          {copied ? 'Copied!' : 'Copy app link'}
        </button>
      </div>
      {status && <div className="vb-pop-note">{status}</div>}
    </div>
  )
}

export function ScenariosPopover(props: {
  state: VirtualBoardState
  onPick: (name: ScenarioName) => void
  onClose: () => void
}) {
  const known = new Set<string>(SCENARIO_GROUPS.flatMap((g) => g.keys))
  const extras = (Object.keys(props.state.scenarios) as ScenarioName[]).filter((k) => !known.has(k))
  const groups =
    extras.length > 0 ? [...SCENARIO_GROUPS, { title: 'Other', keys: extras }] : SCENARIO_GROUPS

  return (
    <div className="vb-popover vb-scenarios-pop" onMouseDown={(e) => e.stopPropagation()}>
      <div className="vb-pop-head">
        <strong>Scenarios</strong>
        <button type="button" className="vb-icon-x" onClick={props.onClose}>
          ×
        </button>
      </div>
      {groups.map((group) => (
        <div key={group.title} className="vb-scen-group">
          <div className="vb-scen-title">{group.title}</div>
          <div className="vb-scen-grid">
            {group.keys
              .filter((key) => key in props.state.scenarios)
              .map((key) => (
                <button
                  key={key}
                  type="button"
                  className={`vb-scen-chip ${key === 'reset' ? 'vb-scen-reset' : ''}`}
                  title={props.state.scenarios[key]}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    props.onPick(key)
                    props.onClose()
                  }}
                >
                  <b>{key}</b>
                  <span>{props.state.scenarios[key]}</span>
                </button>
              ))}
          </div>
        </div>
      ))}
    </div>
  )
}

export function CellBank(props: {
  voltages: number[]
  weakCell: number | null
  bmsEnabled: boolean
  onSelectCell: (index: number) => void
}) {
  const min = props.voltages.length ? Math.min(...props.voltages) : 0
  const max = props.voltages.length ? Math.max(...props.voltages) : 0
  const deltaMv = Math.round((max - min) * 1000)

  return (
    <div className={`vb-cells ${props.bmsEnabled ? '' : 'bms-off'}`}>
      <div className="vb-cells-bars">
        {props.voltages.map((v, i) => {
          const pct = clamp(((v - 3.0) / 1.2) * 100, 6, 100)
          const isWeak = props.weakCell === i
          const isMin = v === min && deltaMv > 15
          return (
            <button
              key={i}
              type="button"
              className={`vb-cell-bar ${isWeak ? 'weak' : isMin ? 'min' : ''}`}
              title={`Cell #${i + 1}: ${v.toFixed(3)} V, click to ${isWeak ? 'heal' : 'weaken'}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => props.onSelectCell(i)}
            >
              <span className="vb-cell-fill" style={{ height: `${pct}%` }} />
            </button>
          )
        })}
      </div>
      <div className="vb-cells-meta">
        <span>
          {props.voltages.length}S · {min.toFixed(3)}–{max.toFixed(3)} V
        </span>
        <b className={deltaMv > 80 ? 'vb-c-bad' : deltaMv > 30 ? 'vb-c-warn' : ''}>
          Δ {deltaMv} mV
        </b>
      </div>
    </div>
  )
}

export function LinkControlsBlock(props: { state: VirtualBoardState; send: Send }) {
  const { board } = props.state
  const f = board.faults
  const setFaults = (faults: Partial<Faults>) => props.send({ type: 'faults', faults })

  return (
    <div className="vb-control-stack">
      <div className="vb-pill-row">
        <button
          type="button"
          className="vb-toggle-chip"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() =>
            setFaults({
              inRange: true,
              refuseConnects: 0,
              handshakeDelayMs: 0,
              latencyMs: 0,
              jitterMs: 0,
              dropPercent: 0,
              corruptPercent: 0,
              fragmentBytes: 0,
              configWrite: 'ack',
            })
          }
        >
          Clean Link
        </button>
      </div>
      <div className="vb-scrub-grid">
        <ScrubNumber
          label="Latency"
          value={f.latencyMs}
          min={0}
          max={1000}
          step={10}
          unit=" ms"
          onChange={(v) => setFaults({ latencyMs: v ?? 0 })}
        />
        <ScrubNumber
          label="Jitter"
          value={f.jitterMs}
          min={0}
          max={1000}
          step={10}
          unit=" ms"
          onChange={(v) => setFaults({ jitterMs: v ?? 0 })}
        />
        <ScrubNumber
          label="Drop %"
          value={f.dropPercent}
          min={0}
          max={100}
          unit="%"
          tone={f.dropPercent > 0 ? 'warn' : undefined}
          onChange={(v) => setFaults({ dropPercent: v ?? 0 })}
        />
        <ScrubNumber
          label="Corrupt %"
          value={f.corruptPercent}
          min={0}
          max={100}
          unit="%"
          tone={f.corruptPercent > 0 ? 'bad' : undefined}
          onChange={(v) => setFaults({ corruptPercent: v ?? 0 })}
        />
        <ScrubNumber
          label="Fragment"
          value={f.fragmentBytes}
          min={0}
          max={64}
          unit=" B"
          onChange={(v) => setFaults({ fragmentBytes: v ?? 0 })}
        />
        <ScrubNumber
          label="Refuse N"
          value={f.refuseConnects}
          min={0}
          max={20}
          tone={f.refuseConnects > 0 ? 'warn' : undefined}
          onChange={(v) => setFaults({ refuseConnects: v ?? 0 })}
        />
        <ScrubNumber
          label="Handshake"
          value={f.handshakeDelayMs}
          min={0}
          max={10000}
          step={250}
          unit=" ms"
          onChange={(v) => setFaults({ handshakeDelayMs: v ?? 0 })}
        />
      </div>
      <div className="vb-mini-meta">
        <span>rx {board.counts.rx}</span>
        <span>tx {board.counts.tx}</span>
        <span>drop {board.counts.dropped}</span>
        <span>crc {board.counts.corrupted}</span>
        <span>{describeBackend(board.backend)}</span>
      </div>
    </div>
  )
}

export function PowerControlsBlock(props: { state: VirtualBoardState; send: Send }) {
  const { ride, settings, overrides, board } = props.state
  const setSettings = (next: Partial<RideSettings>) =>
    props.send({ type: 'settings', settings: next })
  const setOverrides = (next: Partial<RideOverrides>) =>
    props.send({ type: 'overrides', overrides: next })
  const setFaults = (faults: Partial<Faults>) => props.send({ type: 'faults', faults })

  return (
    <div className="vb-control-stack">
      <div className="vb-pill-row">
        <button
          type="button"
          className={`vb-toggle-chip ${settings.chargerA > 0 ? 'cyan' : ''}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setSettings({ chargerA: settings.chargerA > 0 ? 0 : 4 })}
        >
          {settings.chargerA > 0 ? `⚡ Charging ${settings.chargerA}A` : 'Plug Charger (4A)'}
        </button>
        <button
          type="button"
          className={`vb-toggle-chip ${board.faults.bmsEnabled ? 'on' : 'bad'}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setFaults({ bmsEnabled: !board.faults.bmsEnabled })}
        >
          BMS {board.faults.bmsEnabled ? 'ON' : 'OFF'}
        </button>
      </div>
      <div className="vb-scrub-grid">
        <ScrubNumber
          label="SoC"
          value={Math.round(ride.soc * 100)}
          min={0}
          max={100}
          unit="%"
          tone={ride.soc < 0.15 ? 'bad' : 'accent'}
          onChange={(v) => props.send({ type: 'soc', soc: (v ?? 0) / 100 })}
        />
        <ScrubNumber
          label="Charger"
          value={settings.chargerA}
          min={0}
          max={10}
          step={0.5}
          unit=" A"
          tone={settings.chargerA > 0 ? 'cyan' : undefined}
          onChange={(v) => setSettings({ chargerA: v ?? 0 })}
        />
        <ScrubNumber
          label="Weak Cell #"
          value={overrides.weakCell == null ? null : overrides.weakCell + 1}
          min={1}
          max={settings.cells}
          nullable
          tone={overrides.weakCell != null ? 'bad' : undefined}
          onChange={(v) =>
            setOverrides({
              weakCell: v == null ? null : clamp(Math.round(v) - 1, 0, settings.cells - 1),
              weakCellSagMv:
                v != null && overrides.weakCellSagMv === 0 ? 180 : overrides.weakCellSagMv,
            })
          }
        />
        <ScrubNumber
          label="Weak Sag"
          value={overrides.weakCellSagMv}
          min={0}
          max={800}
          step={10}
          unit=" mV"
          tone={overrides.weakCellSagMv > 0 ? 'warn' : undefined}
          onChange={(v) => setOverrides({ weakCellSagMv: v ?? 0 })}
        />
        <ScrubNumber
          label="Cells"
          value={settings.cells}
          min={10}
          max={30}
          unit="S"
          onChange={(v) => setSettings({ cells: v ?? 20 })}
        />
        <ScrubNumber
          label="Capacity"
          value={settings.capacityAh}
          min={2}
          max={30}
          unit=" Ah"
          onChange={(v) => setSettings({ capacityAh: v ?? 10 })}
        />
        <ScrubNumber
          label="Rider"
          value={settings.riderKg}
          min={40}
          max={140}
          unit=" kg"
          onChange={(v) => setSettings({ riderKg: v ?? 80 })}
        />
      </div>
    </div>
  )
}

export function ThermalControlsBlock(props: { state: VirtualBoardState; send: Send }) {
  const { ride, settings, overrides } = props.state
  const setSettings = (next: Partial<RideSettings>) =>
    props.send({ type: 'settings', settings: next })
  const setOverrides = (next: Partial<RideOverrides>) =>
    props.send({ type: 'overrides', overrides: next })

  return (
    <div className="vb-control-stack">
      <div className="vb-pill-row">
        <button
          type="button"
          className="vb-toggle-chip cyan"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => props.send({ type: 'cool-down' })}
        >
          ❄ Cool Down
        </button>
        <button
          type="button"
          className={`vb-toggle-chip ${settings.heatMultiplier > 1 ? 'bad' : ''}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setSettings({ heatMultiplier: settings.heatMultiplier > 1 ? 1 : 25 })}
        >
          {settings.heatMultiplier > 1 ? `Heat ×${settings.heatMultiplier}` : 'Boost Heat ×25'}
        </button>
      </div>
      <div className="vb-scrub-grid">
        <ScrubNumber
          label="Heat ×"
          value={settings.heatMultiplier}
          min={1}
          max={50}
          unit="×"
          tone={settings.heatMultiplier > 1 ? 'warn' : undefined}
          onChange={(v) => setSettings({ heatMultiplier: v ?? 1 })}
        />
        <ScrubNumber
          label="Ambient"
          value={settings.ambientC}
          min={-10}
          max={45}
          unit=" °C"
          onChange={(v) => setSettings({ ambientC: v ?? 20 })}
        />
        <ScrubNumber
          label={`Ctrl + (${ride.mosfetTempC.toFixed(0)}°)`}
          value={overrides.mosfetTempOffsetC}
          min={0}
          max={80}
          unit=" °C"
          tone={tempTone(ride.mosfetTempC, 60, 75)}
          onChange={(v) => setOverrides({ mosfetTempOffsetC: v ?? 0 })}
        />
        <ScrubNumber
          label={`Motor + (${ride.motorTempC.toFixed(0)}°)`}
          value={overrides.motorTempOffsetC}
          min={0}
          max={80}
          unit=" °C"
          tone={tempTone(ride.motorTempC, 80, 100)}
          onChange={(v) => setOverrides({ motorTempOffsetC: v ?? 0 })}
        />
      </div>
    </div>
  )
}

export function ImuControlsBlock(props: { state: VirtualBoardState; send: Send }) {
  const { settings, overrides } = props.state
  const setSettings = (next: Partial<RideSettings>) =>
    props.send({ type: 'settings', settings: next })
  const setOverrides = (next: Partial<RideOverrides>) =>
    props.send({ type: 'overrides', overrides: next })

  return (
    <div className="vb-control-stack">
      <div className="vb-pill-row">
        <button
          type="button"
          className={`vb-toggle-chip ${overrides.bumpsDeg === 0 && overrides.imuNoiseDeg === 0 ? 'on' : ''}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setOverrides({ bumpsDeg: 0, imuNoiseDeg: 0 })}
        >
          Smooth
        </button>
        <button
          type="button"
          className={`vb-toggle-chip ${overrides.bumpsDeg >= 3 && overrides.bumpsDeg < 6 ? 'warn' : ''}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setOverrides({ bumpsDeg: 3.5, imuNoiseDeg: 0.2 })}
        >
          Gravel
        </button>
        <button
          type="button"
          className={`vb-toggle-chip ${overrides.bumpsDeg >= 6 ? 'warn' : ''}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setOverrides({ bumpsDeg: 6, imuNoiseDeg: 0.4 })}
        >
          Cobbles
        </button>
        {(overrides.pitchDeg != null ||
          overrides.rollDeg != null ||
          overrides.faultCode != null) && (
          <button
            type="button"
            className="vb-toggle-chip bad"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setOverrides({ pitchDeg: null, rollDeg: null, faultCode: null })}
          >
            Unpin IMU/Fault
          </button>
        )}
      </div>
      <div className="vb-scrub-grid">
        <ScrubNumber
          label="Slope"
          value={settings.slopePct}
          min={-20}
          max={20}
          unit="%"
          tone={Math.abs(settings.slopePct) >= 10 ? 'warn' : undefined}
          onChange={(v) => setSettings({ slopePct: v ?? 0 })}
        />
        <ScrubNumber
          label="Bumps ±"
          value={overrides.bumpsDeg}
          min={0}
          max={15}
          step={0.5}
          unit="°"
          onChange={(v) => setOverrides({ bumpsDeg: v ?? 0 })}
        />
        <ScrubNumber
          label="IMU Noise"
          value={overrides.imuNoiseDeg}
          min={0}
          max={5}
          step={0.1}
          unit="°"
          onChange={(v) => setOverrides({ imuNoiseDeg: v ?? 0 })}
        />
        <ScrubNumber
          label="Pin Pitch"
          value={overrides.pitchDeg}
          min={-45}
          max={45}
          unit="°"
          nullable
          tone={overrides.pitchDeg != null ? 'warn' : undefined}
          onChange={(v) => setOverrides({ pitchDeg: v })}
        />
        <ScrubNumber
          label="Pin Roll"
          value={overrides.rollDeg}
          min={-80}
          max={80}
          unit="°"
          nullable
          tone={overrides.rollDeg != null ? 'warn' : undefined}
          onChange={(v) => setOverrides({ rollDeg: v })}
        />
        <ScrubNumber
          label="Fault Code"
          value={overrides.faultCode}
          min={0}
          max={255}
          nullable
          tone={overrides.faultCode != null ? 'bad' : undefined}
          onChange={(v) => setOverrides({ faultCode: v })}
        />
      </div>
    </div>
  )
}

export function WorldControlsBlock(props: { state: VirtualBoardState; send: Send }) {
  const { world } = props.state
  const sendWorld = (control: WorldControl) => props.send({ type: 'world', control })
  const gpsModes: WorldGpsMode[] = ['live', 'weak', 'lost', 'off']

  return (
    <div className="vb-control-stack">
      <div className="vb-pill-row">
        {gpsModes.map((mode) => (
          <button
            key={mode}
            type="button"
            className={`vb-toggle-chip ${world.gpsMode === mode ? 'active' : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => sendWorld({ type: 'gps-mode', mode })}
          >
            GPS {mode}
          </button>
        ))}
      </div>
      <div className="vb-pill-row">
        <button
          type="button"
          className={`vb-toggle-chip ${world.headingMode === 'follow' ? 'active' : ''}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => sendWorld({ type: 'heading', mode: 'follow' })}
        >
          Compass follow
        </button>
        <button
          type="button"
          className={`vb-toggle-chip ${world.headingMode === 'spin' ? 'active' : ''}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => sendWorld({ type: 'heading', mode: 'spin', spinDegPerSec: 20 })}
        >
          Spin 20°/s
        </button>
        <button
          type="button"
          className={`vb-toggle-chip ${world.headingMode === 'off' ? 'active' : ''}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => sendWorld({ type: 'heading', mode: 'off' })}
        >
          Real compass
        </button>
      </div>
      <div className="vb-scrub-grid">
        <ScrubNumber
          label="Accuracy"
          value={world.accuracyM}
          min={1}
          max={200}
          step={1}
          unit=" m"
          onChange={(v) => sendWorld({ type: 'accuracy', accuracyM: v ?? 4 })}
        />
        <ScrubNumber
          label="GPS Jitter"
          value={world.jitterM}
          min={0}
          max={100}
          step={1}
          unit=" m"
          onChange={(v) => sendWorld({ type: 'jitter', jitterM: v ?? 0 })}
        />
        <ScrubNumber
          label="Heading"
          value={world.headingDeg ?? 0}
          min={0}
          max={359}
          step={5}
          unit="°"
          onChange={(v) => sendWorld({ type: 'heading', mode: 'fixed', headingDeg: v ?? 0 })}
        />
        <ScrubNumber
          label="Altitude"
          value={world.altitudeM}
          min={-100}
          max={3000}
          step={10}
          unit=" m"
          onChange={(v) => sendWorld({ type: 'altitude', altitudeM: v ?? 120 })}
        />
      </div>
      <div className="vb-pill-row">
        <button
          type="button"
          className="vb-toggle-chip"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => sendWorld({ type: 'jump', meters: 250 })}
        >
          Jump 250 m
        </button>
        <button
          type="button"
          className="vb-toggle-chip"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => sendWorld({ type: 'reset' })}
        >
          Reset world
        </button>
      </div>
    </div>
  )
}

export function HeelHoldPad(props: {
  side: 'left' | 'right'
  active: boolean
  code: string
  hold: RideControls['hold']
  label: string
}) {
  const release = () => props.hold(props.code, false)
  return (
    <button
      type="button"
      className={`vb-foot-btn ${props.active ? 'engaged' : 'lifted'}`}
      title={`Hold to lift ${props.side} heel (${props.code === 'KeyQ' ? 'Q' : 'E'})`}
      onMouseDown={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        props.hold(props.code, true)
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
    >
      <span>{props.label}</span>
      <em>{props.active ? 'ON' : 'OFF'}</em>
    </button>
  )
}
