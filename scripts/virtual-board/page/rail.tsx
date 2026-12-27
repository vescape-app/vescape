import type { ReactNode } from 'react'

import type { Faults } from '../board.ts'
import type { VirtualBoardState } from '../control.ts'
import {
  ImuControlsBlock,
  LinkControlsBlock,
  PowerControlsBlock,
  ThermalControlsBlock,
  WorldControlsBlock,
  WRITE_MODE_SHORT,
} from './controls.tsx'
import { WRITE_MODES } from '../commands.ts'
import type { Send } from './session.ts'

export type TuneTab = 'terrain' | 'power' | 'thermal' | 'link' | 'world'

interface Condition {
  label: string
  hint: string
  kbd?: string
  active?: (state: VirtualBoardState) => boolean
  value?: (state: VirtualBoardState) => string | null
  apply: (state: VirtualBoardState, send: Send, on: boolean) => void
}

interface Group {
  tab: TuneTab
  title: string
  conditions: Condition[]
}

const FLAKY_LINK: Partial<Faults> = {
  latencyMs: 80,
  jitterMs: 150,
  dropPercent: 10,
  corruptPercent: 3,
  fragmentBytes: 20,
}
const CLEAN_LINK: Partial<Faults> = {
  latencyMs: 0,
  jitterMs: 0,
  dropPercent: 0,
  corruptPercent: 0,
  fragmentBytes: 0,
}

const GROUPS: Group[] = [
  {
    tab: 'terrain',
    title: 'Terrain',
    conditions: [
      {
        label: 'Hill',
        hint: '14% climb; tune for downhill',
        active: (s) => s.settings.slopePct !== 0,
        value: (s) => (s.settings.slopePct ? `${s.settings.slopePct}%` : null),
        apply: (_, send, on) => send({ type: 'settings', settings: { slopePct: on ? 14 : 0 } }),
      },
      {
        label: 'Cobbles',
        hint: 'Pitch and roll bumps plus IMU noise',
        active: (s) => s.overrides.bumpsDeg > 0 || s.overrides.imuNoiseDeg > 0,
        value: (s) => (s.overrides.bumpsDeg ? `±${s.overrides.bumpsDeg}°` : null),
        apply: (_, send, on) =>
          send({
            type: 'overrides',
            overrides: on ? { bumpsDeg: 6, imuNoiseDeg: 0.4 } : { bumpsDeg: 0, imuNoiseDeg: 0 },
          }),
      },
    ],
  },
  {
    tab: 'power',
    title: 'Power',
    conditions: [
      {
        label: 'Charger',
        hint: 'Charger plugged in at 4 A',
        active: (s) => s.settings.chargerA > 0,
        value: (s) => (s.settings.chargerA ? `${s.settings.chargerA} A` : null),
        apply: (_, send, on) => send({ type: 'settings', settings: { chargerA: on ? 4 : 0 } }),
      },
      {
        label: 'Weak cell',
        hint: 'Cell 4 sags 180 mV under load; click a cell to pick another',
        active: (s) => s.overrides.weakCell != null,
        value: (s) => (s.overrides.weakCell != null ? `#${s.overrides.weakCell + 1}` : null),
        apply: (_, send, on) =>
          send({
            type: 'overrides',
            overrides: on
              ? { weakCell: 3, weakCellSagMv: 180 }
              : { weakCell: null, weakCellSagMv: 0 },
          }),
      },
      {
        label: 'BMS off',
        hint: 'Board stops answering BMS requests',
        active: (s) => !s.board.faults.bmsEnabled,
        apply: (_, send, on) => send({ type: 'faults', faults: { bmsEnabled: !on } }),
      },
    ],
  },
  {
    tab: 'thermal',
    title: 'Heat',
    conditions: [
      {
        label: 'Overheat',
        hint: 'Heat builds 25× faster',
        active: (s) => s.settings.heatMultiplier > 1,
        value: (s) => (s.settings.heatMultiplier > 1 ? `×${s.settings.heatMultiplier}` : null),
        apply: (_, send, on) =>
          send({ type: 'settings', settings: { heatMultiplier: on ? 25 : 1 } }),
      },
      {
        label: 'Cool down',
        hint: 'Drop controller and motor to ambient now',
        apply: (_, send) => send({ type: 'cool-down' }),
      },
    ],
  },
  {
    tab: 'link',
    title: 'Link',
    conditions: [
      {
        label: 'Flaky link',
        hint: 'Latency, jitter, 10% lost, 3% corrupt, 20 B fragments',
        active: (s) =>
          Object.keys(CLEAN_LINK).some((key) => s.board.faults[key as keyof Faults] !== 0),
        apply: (_, send, on) => send({ type: 'faults', faults: on ? FLAKY_LINK : CLEAN_LINK }),
      },
      {
        label: 'Out of range',
        hint: 'Board stops advertising and drops the link',
        active: (s) => !s.board.faults.inRange,
        apply: (_, send, on) => send({ type: 'faults', faults: { inRange: !on } }),
      },
      {
        label: 'Slow handshake',
        hint: '4 s before the link is ready; drops the link to show it',
        active: (s) => s.board.faults.handshakeDelayMs > 0,
        value: (s) =>
          s.board.faults.handshakeDelayMs ? `${s.board.faults.handshakeDelayMs / 1000} s` : null,
        apply: (_, send, on) => {
          send({ type: 'faults', faults: { handshakeDelayMs: on ? 4000 : 0 } })
          if (on) send({ type: 'drop-link' })
        },
      },
      {
        label: 'Refuse reconnects',
        hint: 'Drop the link, then refuse the next 3 connects',
        active: (s) => s.board.faults.refuseConnects > 0,
        value: (s) =>
          s.board.faults.refuseConnects ? `${s.board.faults.refuseConnects} left` : null,
        apply: (_, send, on) => {
          send({ type: 'faults', faults: { refuseConnects: on ? 3 : 0 } })
          if (on) send({ type: 'drop-link' })
        },
      },
      {
        label: 'Drop link',
        hint: 'Cut the link once; the app should reconnect',
        kbd: 'L',
        apply: (_, send) => send({ type: 'drop-link' }),
      },
    ],
  },
  {
    tab: 'world',
    title: 'World',
    conditions: [
      {
        label: 'Weak GPS',
        hint: 'Raise simulated accuracy above 20 m to trigger Weak GPS',
        active: (s) => s.world.gpsMode === 'weak',
        value: (s) => (s.world.gpsMode === 'weak' ? `±${s.world.accuracyM} m` : null),
        apply: (_, send, on) =>
          send({ type: 'world', control: { type: 'gps-mode', mode: on ? 'weak' : 'live' } }),
      },
      {
        label: 'GPS lost',
        hint: 'Stop sending fixes while keeping simulated GPS active',
        active: (s) => s.world.gpsMode === 'lost',
        apply: (_, send, on) =>
          send({ type: 'world', control: { type: 'gps-mode', mode: on ? 'lost' : 'live' } }),
      },
      {
        label: 'OS GPS',
        hint: 'Release simulated GPS so the app uses the device OS GPS',
        active: (s) => s.world.gpsMode === 'off',
        apply: (_, send, on) =>
          send({ type: 'world', control: { type: 'gps-mode', mode: on ? 'off' : 'live' } }),
      },
      {
        label: 'Compass',
        hint: 'Send simulated phone compass heading to Compass map mode',
        active: (s) => s.world.headingDeg != null,
        value: (s) => (s.world.headingDeg == null ? null : `${Math.round(s.world.headingDeg)}°`),
        apply: (_, send, on) =>
          send({ type: 'world', control: { type: 'heading', mode: on ? 'follow' : 'off' } }),
      },
    ],
  },
]

export function ConditionRail(props: {
  state: VirtualBoardState
  send: Send
  tune: TuneTab | null
  onTune: (tab: TuneTab | null) => void
  children?: ReactNode
}) {
  const { state, send } = props
  const writeMode = state.board.faults.configWrite
  return (
    <nav className="vb-rail" onMouseDown={(event) => event.preventDefault()}>
      {props.children}
      {GROUPS.map((group) => (
        <section key={group.tab} className="vb-rail-group">
          <header>
            <span>{group.title}</span>
            <button
              type="button"
              className={`vb-tune-btn ${props.tune === group.tab ? 'active' : ''}`}
              title={`Tune ${group.title.toLowerCase()}`}
              onClick={() => props.onTune(props.tune === group.tab ? null : group.tab)}
            >
              tune
            </button>
          </header>
          {group.conditions.map((condition) => {
            const on = condition.active?.(state) ?? false
            const value = condition.value?.(state)
            return (
              <button
                key={condition.label}
                type="button"
                className={`vb-cond ${condition.active ? 'toggle' : 'action'} ${on ? 'on' : ''}`}
                title={condition.hint}
                onClick={() => condition.apply(state, send, !on)}
              >
                <span>{condition.label}</span>
                {value ? <em>{value}</em> : null}
                {condition.kbd ? <kbd>{condition.kbd}</kbd> : null}
              </button>
            )
          })}
        </section>
      ))}
      <section className="vb-rail-group">
        <header>
          <span>Config write</span>
        </header>
        <div className="vb-write-modes">
          {WRITE_MODES.map((mode) => (
            <button
              key={mode}
              type="button"
              className={`vb-cond ${mode === writeMode ? (mode === 'ack' ? 'on ok' : 'on') : ''}`}
              title={mode}
              onClick={() => send({ type: 'faults', faults: { configWrite: mode } })}
            >
              {WRITE_MODE_SHORT[mode]}
            </button>
          ))}
        </div>
      </section>
    </nav>
  )
}

export function TunePopover(props: {
  state: VirtualBoardState
  send: Send
  tab: TuneTab
  onClose: () => void
}) {
  const { state, send } = props
  const title = GROUPS.find((group) => group.tab === props.tab)?.title
  return (
    <div className="vb-popover vb-tune-pop" onMouseDown={(event) => event.stopPropagation()}>
      <div className="vb-pop-head">
        <strong>{title}</strong>
        <button type="button" className="vb-icon-x" onClick={props.onClose}>
          ×
        </button>
      </div>
      {props.tab === 'terrain' && <ImuControlsBlock state={state} send={send} />}
      {props.tab === 'power' && <PowerControlsBlock state={state} send={send} />}
      {props.tab === 'thermal' && <ThermalControlsBlock state={state} send={send} />}
      {props.tab === 'link' && <LinkControlsBlock state={state} send={send} />}
      {props.tab === 'world' && <WorldControlsBlock state={state} send={send} />}
    </div>
  )
}
