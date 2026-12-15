import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

import { replayRefusal, type VirtualBoardState } from '../control.ts'
import { BatteryPopover, BatterySwitcher } from './batteries.tsx'
import { BoardSwitcher, NewBoardPopover } from './boards.tsx'
import { clamp } from '../ride.ts'
import { ConsolePanel } from './console.tsx'
import {
  CellBank,
  ConnectPopover,
  HeelHoldPad,
  ScenariosPopover,
  isEngaged,
  isFaultState,
  stateLabel,
  tempTone,
} from './controls.tsx'
import { ConditionRail, TunePopover, type TuneTab } from './rail.tsx'
import { useHub, useRideInput, useServer, type RideControls, type Send } from './session.ts'
import { useTrackCanvas } from './track.ts'

type Overlay = null | 'connect' | 'scenarios' | 'new-board'

function useSelectedBoard(ids: string[] | null): [string | null, (id: string) => void] {
  const [hash, setHash] = useState(() => decodeURIComponent(location.hash.slice(1)))
  useEffect(() => {
    const onHash = () => setHash(decodeURIComponent(location.hash.slice(1)))
    addEventListener('hashchange', onHash)
    return () => removeEventListener('hashchange', onHash)
  }, [])
  const select = (id: string) => {
    location.hash = encodeURIComponent(id)
    setHash(id)
  }
  if (ids == null) return [null, select]
  return [ids.includes(hash) ? hash : (ids[0] ?? null), select]
}

function App() {
  const hub = useHub()
  const [selected, select] = useSelectedBoard(hub.boards?.map((board) => board.id) ?? null)
  const { state, online, send } = useServer(selected)
  const controls = useRideInput(send, state)
  const [overlay, setOverlay] = useState<Overlay>(null)
  const [tune, setTune] = useState<TuneTab | null>(null)
  const [openBattery, setOpenBattery] = useState<string | null>(null)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOverlay(null)
      setTune(null)
      setOpenBattery(null)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])

  const toggle = (next: Overlay) => setOverlay((current) => (current === next ? null : next))
  const newBoard = overlay === 'new-board' && (
    <div className="vb-anchor top-left">
      <NewBoardPopover
        onCreated={(created) => {
          setOverlay(null)
          select(created.id)
        }}
        onClose={() => setOverlay(null)}
      />
    </div>
  )
  if (hub.boards?.length === 0)
    return (
      <main className="vb-loading">
        <button type="button" className="vb-btn vb-btn-accent" onClick={() => toggle('new-board')}>
          + New board
        </button>
        {newBoard}
      </main>
    )
  if (!state || !hub.boards)
    return <main className="vb-loading">Connecting to the virtual hub…</main>
  const { ride, board } = state

  return (
    <main className="vb-root">
      <header className="vb-top" onMouseDown={(event) => event.preventDefault()}>
        <button
          type="button"
          className="vb-chip-btn vb-brand-chip"
          onClick={() => toggle('connect')}
        >
          <span className={`vb-dot ${online && hub.online ? 'ok' : 'bad'}`} />
          <span className={`vb-dot ${board.attached ? 'ok' : 'muted'}`} />
          <b>{state.hardware.deviceName}</b>
          <em>{board.attached ? (board.platform ?? 'app') : 'connect'}</em>
        </button>
        <button
          type="button"
          className={`vb-chip-btn ${!board.powered || !board.faults.inRange ? 'bad' : board.link === 'linked' ? 'ok' : 'warn'}`}
          onClick={() => {
            setOpenBattery(null)
            setTune((current) => (current === 'link' ? null : 'link'))
          }}
        >
          <span>
            {!board.powered
              ? 'POWERED OFF'
              : !board.faults.inRange
                ? 'OUT OF RANGE'
                : board.link.toUpperCase()}
          </span>
          <em>
            {board.counts.rx}↓ {board.counts.tx}↑
            {board.counts.dropped > 0 ? ` · ${board.counts.dropped}✕` : ''}
            {board.counts.corrupted > 0 ? ` · ${board.counts.corrupted}⚡` : ''}
          </em>
        </button>
        <span className="vb-top-hint">
          {controls.gamepad
            ? `🎮 ${controls.gamepad}`
            : 'W/S throttle · A/D carve · Space mount · Q/E heel · / command'}
        </span>
        <div className="vb-top-right">
          <button
            type="button"
            className={`vb-chip-btn ${ride.mode === 'replay' ? 'violet' : ''}`}
            disabled={ride.mode === 'live' && replayRefusal(board.backend) != null}
            title={replayRefusal(board.backend) ?? undefined}
            onClick={() => send({ type: 'mode', mode: ride.mode === 'live' ? 'replay' : 'live' })}
          >
            {ride.mode === 'live'
              ? 'LIVE'
              : `REPLAY ${(ride.replayPositionMs / 1000).toFixed(0)}/${(ride.replayDurationMs / 1000).toFixed(0)}s`}
          </button>
          <button type="button" className="vb-chip-btn" onClick={() => toggle('scenarios')}>
            Scenarios
          </button>
          <button
            type="button"
            className="vb-chip-btn warn"
            title="Reset ride and clear every fault"
            onClick={controls.reset}
          >
            Reset <kbd>R</kbd>
          </button>
        </div>
      </header>

      <ConditionRail
        state={state}
        send={send}
        tune={tune}
        onTune={(tab) => {
          setOpenBattery(null)
          setTune(tab)
        }}
      >
        <BoardSwitcher
          boards={hub.boards}
          selected={selected}
          onSelect={select}
          onNew={() => toggle('new-board')}
        />
        <BatterySwitcher
          batteries={hub.batteries}
          board={board.id}
          open={openBattery}
          onOpen={(id) => {
            setTune(null)
            setOpenBattery(id)
          }}
        />
      </ConditionRail>
      <Stage state={state} send={send} controls={controls} />
      <ConsolePanel state={state} send={send} />

      {hub.batteries.some((battery) => battery.id === openBattery) && openBattery && (
        <div className="vb-anchor tune">
          <BatteryPopover
            key={openBattery}
            id={openBattery}
            board={board.id}
            onClose={() => setOpenBattery(null)}
          />
        </div>
      )}
      {tune && (
        <div className="vb-anchor tune">
          <TunePopover state={state} send={send} tab={tune} onClose={() => setTune(null)} />
        </div>
      )}
      {overlay === 'connect' && (
        <div className="vb-anchor top-left">
          <ConnectPopover state={state} online={online} onClose={() => setOverlay(null)} />
        </div>
      )}
      {newBoard}
      {overlay === 'scenarios' && (
        <div className="vb-anchor top-right">
          <ScenariosPopover
            state={state}
            onPick={(name) => send({ type: 'scenario', name })}
            onClose={() => setOverlay(null)}
          />
        </div>
      )}
    </main>
  )
}

function Stage(props: { state: VirtualBoardState; send: Send; controls: RideControls }) {
  const { state, send, controls } = props
  const { canvas, clear } = useTrackCanvas(state)
  const { ride, board, settings, overrides, input } = state
  const mounted = input.leftPad || input.rightPad
  const engaged = isEngaged(ride.state)
  const faulted = isFaultState(ride.state)

  const toggleWeakCell = (index: number) => {
    const weakCell = overrides.weakCell === index ? null : index
    send({
      type: 'overrides',
      overrides: { weakCell, weakCellSagMv: weakCell != null ? overrides.weakCellSagMv || 180 : 0 },
    })
  }

  return (
    <section className="vb-stage">
      <div className="vb-map">
        <canvas ref={canvas} aria-label="top-down track, heading up" />
        <button
          type="button"
          className="vb-chip-btn vb-clear-trail"
          onMouseDown={(event) => event.preventDefault()}
          onClick={clear}
        >
          Clear trail
        </button>
      </div>

      <div className="vb-hud">
        <div className="vb-hud-left" onMouseDown={(event) => event.preventDefault()}>
          <div className="vb-speed-cluster">
            <div className="vb-big-speed">
              <strong>{Math.abs(ride.speedKmh).toFixed(1)}</strong>
              <span>km/h</span>
            </div>
            <div className="vb-state-col">
              <span className={`vb-state-badge ${faulted ? 'bad' : engaged ? 'ok' : 'warn'}`}>
                {stateLabel(ride.state)}
              </span>
              <span className="vb-sub-stat">
                {ride.odometerKm.toFixed(2)} km · {ride.headingDeg.toFixed(0)}°
              </span>
            </div>
          </div>
          <div className="vb-att-row">
            <MiniAttitude pitchDeg={ride.pitchDeg} rollDeg={ride.rollDeg} engaged={engaged} />
            <div className="vb-att-nums">
              <AngleStat label="pitch" deg={ride.pitchDeg} pinned={overrides.pitchDeg != null} />
              <AngleStat label="roll" deg={ride.rollDeg} pinned={overrides.rollDeg != null} />
              <div className="vb-inline-stat">
                <span>pads</span>
                <b>{['off', 'half', 'full'][ride.switchState] ?? ride.switchState}</b>
              </div>
            </div>
          </div>
          <div className="vb-ride-actions">
            <button
              type="button"
              className={`vb-mount-btn ${mounted ? 'on' : ''}`}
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
        </div>

        <div className="vb-hud-right" onMouseDown={(event) => event.preventDefault()}>
          <div className="vb-telem-grid">
            <Telemetry
              label="duty"
              value={`${ride.dutyPct}%`}
              tone={ride.dutyPct >= 80 ? 'warn' : ''}
            />
            <Telemetry label="motor A" value={ride.motorCurrentA.toFixed(1)} />
            <Telemetry
              label="batt A"
              value={ride.batteryCurrentA.toFixed(1)}
              tone={ride.batteryCurrentA < 0 ? 'cyan' : ''}
            />
            <Telemetry
              label="ctrl"
              value={`${ride.mosfetTempC.toFixed(0)}°C`}
              tone={tempTone(ride.mosfetTempC, 60, 75)}
            />
            <Telemetry
              label="motor"
              value={`${ride.motorTempC.toFixed(0)}°C`}
              tone={tempTone(ride.motorTempC, 80, 100)}
            />
            <Telemetry
              label={settings.chargerA > 0 ? '⚡ SoC' : 'pack'}
              value={`${(ride.soc * 100).toFixed(0)}% · ${ride.batteryVoltageV.toFixed(1)}V`}
              tone={ride.soc < 0.15 ? 'bad' : settings.chargerA > 0 ? 'cyan' : ''}
            />
          </div>
          <CellBank
            voltages={ride.cellVoltages}
            weakCell={overrides.weakCell}
            bmsEnabled={board.faults.bmsEnabled}
            onSelectCell={toggleWeakCell}
          />
        </div>
      </div>
    </section>
  )
}

function Telemetry(props: { label: string; value: string; tone?: string }) {
  return (
    <div className={`vb-telem-cell ${props.tone ?? ''}`}>
      <span>{props.label}</span>
      <b>{props.value}</b>
    </div>
  )
}

function AngleStat(props: { label: string; deg: number; pinned: boolean }) {
  return (
    <div className="vb-inline-stat">
      <span>{props.label}</span>
      <b className={props.pinned ? 'vb-c-warn' : ''}>
        {props.deg > 0 ? '+' : ''}
        {props.deg.toFixed(1)}°
      </b>
    </div>
  )
}

function MiniAttitude(props: { pitchDeg: number; rollDeg: number; engaged: boolean }) {
  const pitch = clamp(props.pitchDeg, -35, 35)
  const roll = clamp(props.rollDeg, -45, 45)
  const deck = props.engaged ? '#3ddc97' : '#8a919c'
  return (
    <svg className="vb-mini-att" viewBox="-48 -24 96 48" aria-label="board pitch and roll">
      <line x1="-42" y1="14" x2="42" y2="14" stroke="rgba(255,255,255,0.14)" strokeWidth="1" />
      <g transform={`translate(-16, 6) rotate(${-pitch})`}>
        <rect x="-22" y="-2.5" width="44" height="5" rx="2.5" fill={deck} />
        <circle r="7.5" fill="#11161e" stroke="#475569" strokeWidth="2" />
      </g>
      <g transform={`translate(28, 12) rotate(${roll})`}>
        <rect x="-12" y="-13" width="24" height="4" rx="2" fill={deck} />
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

createRoot(document.getElementById('root')!).render(<App />)
