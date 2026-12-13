import { useEffect, useState } from 'react'

import type { HubBoard } from '../hub.ts'
import { createBoard, listFirmware, powerBoard, removeBoard, type FirmwareList } from './session.ts'

export function BoardSwitcher(props: {
  boards: HubBoard[]
  selected: string | null
  onSelect: (id: string) => void
  onNew: () => void
}) {
  const [error, setError] = useState<string | null>(null)
  const run = (task: Promise<unknown>) =>
    task.then(
      () => setError(null),
      (failure: unknown) => setError(String(failure)),
    )
  return (
    <section className="vb-rail-group vb-boards">
      <header>
        <span>Boards</span>
        <button type="button" className="vb-tune-btn" title="Add a board" onClick={props.onNew}>
          + new
        </button>
      </header>
      {props.boards.map((board) => (
        <div
          key={board.id}
          className={`vb-board-row ${board.id === props.selected ? 'selected' : ''}`}
        >
          <button
            type="button"
            className="vb-board-pick"
            title={`${board.id} · ${board.topology} · ${board.firmware ?? '?'} · ${board.refloatVersion ?? '?'}`}
            onClick={() => props.onSelect(board.id)}
          >
            <span>{board.name}</span>
            <em>{board.backend === 'emulated' ? 'emu' : 'fix'}</em>
          </button>
          <button
            type="button"
            className={`vb-power ${board.powered ? 'on' : ''}`}
            title={board.powered ? 'Power off' : 'Power on'}
            onClick={() => void run(powerBoard(board.id, !board.powered))}
          >
            {board.powered ? 'ON' : 'OFF'}
          </button>
          <button
            type="button"
            className="vb-board-rm"
            title={`Remove ${board.id}`}
            onClick={() => void run(removeBoard(board.id))}
          >
            ×
          </button>
        </div>
      ))}
      {error && <div className="vb-board-error">{error}</div>}
    </section>
  )
}

type Source = 'fixture' | 'emulated'

export function NewBoardPopover(props: {
  onCreated: (board: HubBoard) => void
  onClose: () => void
}) {
  const [catalog, setCatalog] = useState<FirmwareList | null>(null)
  const [source, setSource] = useState<Source>('emulated')
  const [name, setName] = useState('')
  const [recording, setRecording] = useState('')
  const [vesc, setVesc] = useState('')
  const [refloat, setRefloat] = useState('')
  const [topology, setTopology] = useState('')
  const [status, setStatus] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    listFirmware().then(
      (list) => {
        setCatalog(list)
        setRecording((current) => current || (list.recordings[0] ?? ''))
        setVesc((current) => current || (list.firmware.at(-1)?.id ?? ''))
        setRefloat((current) => current || (list.packages.at(-1)?.id ?? ''))
      },
      (error: unknown) => setStatus(String(error)),
    )
  }, [])

  const built = (builds: unknown[]) => (builds.length ? ' ✓ built' : '')

  const submit = () => {
    setBusy(true)
    setStatus(source === 'emulated' ? 'Building and starting firmware…' : 'Adding…')
    createBoard({
      name: name.trim() || undefined,
      topology: topology || undefined,
      ...(source === 'emulated' ? { vesc, refloat } : { recording }),
    }).then(
      (board) => {
        setBusy(false)
        props.onCreated(board)
      },
      (error: unknown) => {
        setBusy(false)
        setStatus(String(error))
      },
    )
  }

  return (
    <div className="vb-popover vb-new-board" onMouseDown={(event) => event.stopPropagation()}>
      <div className="vb-pop-head">
        <strong>New board</strong>
        <button type="button" className="vb-icon-x" onClick={props.onClose}>
          ×
        </button>
      </div>
      <label className="vb-form-row">
        <span>Name</span>
        <input value={name} placeholder="auto" onChange={(event) => setName(event.target.value)} />
      </label>
      <label className="vb-form-row">
        <span>Source</span>
        <select value={source} onChange={(event) => setSource(event.target.value as Source)}>
          <option value="emulated">Emulated VESC × Refloat</option>
          <option value="fixture">Fixture recording</option>
        </select>
      </label>
      {source === 'emulated' ? (
        <>
          <label className="vb-form-row">
            <span>VESC</span>
            <select value={vesc} onChange={(event) => setVesc(event.target.value)}>
              {catalog?.firmware.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.id} · {entry.vendor}
                  {built(entry.builds)}
                </option>
              ))}
            </select>
          </label>
          <label className="vb-form-row">
            <span>Refloat</span>
            <select value={refloat} onChange={(event) => setRefloat(event.target.value)}>
              {catalog?.packages.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.id} · {entry.vendor}
                  {built(entry.builds)}
                </option>
              ))}
            </select>
          </label>
        </>
      ) : (
        <label className="vb-form-row">
          <span>Recording</span>
          <select value={recording} onChange={(event) => setRecording(event.target.value)}>
            {catalog?.recordings.map((entry) => (
              <option key={entry} value={entry}>
                {entry}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="vb-form-row">
        <span>Topology</span>
        <input
          value={topology}
          placeholder={source === 'emulated' ? 'direct' : 'from recording'}
          title="direct, can-bridge or can-bridge:<can id>"
          onChange={(event) => setTopology(event.target.value)}
        />
      </label>
      <div className="vb-action-row">
        <button
          type="button"
          className="vb-btn vb-btn-accent"
          disabled={busy || catalog == null}
          onClick={submit}
        >
          Add board
        </button>
      </div>
      {status && <div className="vb-pop-note">{status}</div>}
    </div>
  )
}
