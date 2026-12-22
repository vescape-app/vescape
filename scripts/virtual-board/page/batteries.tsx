import { useEffect, useState } from 'react'

import type { BatteryState, HubBattery } from '../battery.ts'
import { CellBank } from './controls.tsx'
import {
  commandBattery,
  createBattery,
  fetchBattery,
  powerBattery,
  removeBattery,
} from './session.ts'

const STATE_POLL_MS = 300

export function BatterySwitcher(props: {
  batteries: HubBattery[]
  board: string
  open: string | null
  onOpen: (id: string | null) => void
}) {
  const [error, setError] = useState<string | null>(null)
  const run = (task: Promise<unknown>) =>
    task.then(
      () => setError(null),
      (failure: unknown) => setError(String(failure)),
    )
  const add = async () => props.onOpen((await createBattery({ follow: props.board })).id)
  return (
    <section className="vb-rail-group vb-boards">
      <header>
        <span>Batteries</span>
        <button
          type="button"
          className="vb-tune-btn"
          title="Add an External Battery on the selected board's pack"
          onClick={() => void run(add())}
        >
          + new
        </button>
      </header>
      {props.batteries.map((battery) => (
        <div
          key={battery.id}
          className={`vb-board-row ${battery.id === props.open ? 'selected' : ''}`}
        >
          <button
            type="button"
            className="vb-board-pick"
            title={battery.follow ? `${battery.id} · cells of ${battery.follow}` : battery.id}
            onClick={() => props.onOpen(battery.id === props.open ? null : battery.id)}
          >
            <span>{battery.name}</span>
          </button>
          <button
            type="button"
            className={`vb-power ${battery.powered ? 'on' : ''}`}
            title={battery.powered ? 'Power off' : 'Power on'}
            onClick={() => void run(powerBattery(battery.id, !battery.powered))}
          >
            {battery.powered ? 'ON' : 'OFF'}
          </button>
          <button
            type="button"
            className="vb-board-rm"
            title={`Remove ${battery.id}`}
            onClick={() => void run(removeBattery(battery.id))}
          >
            ×
          </button>
        </div>
      ))}
      {error && <div className="vb-board-error">{error}</div>}
    </section>
  )
}

export function BatteryPopover(props: { id: string; board: string; onClose: () => void }) {
  const { id } = props
  const [state, setState] = useState<BatteryState | null>(null)
  const [line, setLine] = useState('')
  const [status, setStatus] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    const load = () =>
      fetchBattery(id).then(
        (next) => active && setState(next),
        (error: unknown) => active && setStatus(String(error)),
      )
    void load()
    const timer = setInterval(() => void load(), STATE_POLL_MS)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [id])

  const run = (text: string) =>
    void commandBattery(id, text).then(
      ({ results, state: next }) => {
        setState(next)
        setStatus(results.find((result) => !result.ok)?.message ?? null)
      },
      (error: unknown) => setStatus(String(error)),
    )

  const { settings } = state ?? {}
  const toggles = state &&
    settings && [
      {
        label: 'Own cells',
        on: state.follow == null,
        line: state.follow ? 'follow off' : `follow ${props.board}`,
      },
      {
        label: 'Out of range',
        on: !settings.inRange,
        line: `range ${settings.inRange ? 'out' : 'in'}`,
      },
      { label: 'No replies', on: settings.mute, line: `mute ${settings.mute ? 'off' : 'on'}` },
      {
        label: 'Bad CRC',
        on: settings.corrupt,
        line: `corrupt ${settings.corrupt ? 'off' : 'on'}`,
      },
      {
        label: 'Split replies',
        on: settings.splitBytes > 0,
        line: `split ${settings.splitBytes ? 0 : 20}`,
      },
    ]

  return (
    <div className="vb-popover" onMouseDown={(event) => event.stopPropagation()}>
      <div className="vb-pop-head">
        <strong>{state?.name ?? id}</strong>
        <button type="button" className="vb-icon-x" onClick={props.onClose}>
          ×
        </button>
      </div>
      {state && settings && toggles && (
        <>
          <div className="vb-pop-note">
            {state.linked ? 'App connected' : 'No app connected'} · {state.counts.requests} requests
            · {state.counts.replies} replies
          </div>
          {state.counts.unsafe > 0 && (
            <div className="vb-board-error">
              The app sent {state.counts.unsafe} requests that are not reads
            </div>
          )}
          <CellBank
            voltages={state.cellVoltages}
            weakCell={state.follow ? null : settings.weakCell}
            bmsEnabled
            onSelectCell={(index) =>
              run(settings.weakCell === index ? 'weak off' : `weak ${index + 1}`)
            }
          />
          <div className="vb-write-modes">
            {toggles.map((toggle) => (
              <button
                key={toggle.label}
                type="button"
                className={`vb-cond ${toggle.on ? 'on' : ''}`}
                title={toggle.line}
                onClick={() => run(toggle.line)}
              >
                {toggle.label}
              </button>
            ))}
            <button type="button" className="vb-cond action" onClick={() => run('drop')}>
              Drop link
            </button>
          </div>
          <form
            onSubmit={(event) => {
              event.preventDefault()
              run(line)
              setLine('')
            }}
          >
            <label className="vb-form-row">
              <span>Command</span>
              <input
                value={line}
                placeholder="cells 32; volts 3.7; weak 4 180"
                onChange={(event) => setLine(event.target.value)}
              />
            </label>
          </form>
        </>
      )}
      {status && <div className="vb-pop-note">{status}</div>}
    </div>
  )
}
