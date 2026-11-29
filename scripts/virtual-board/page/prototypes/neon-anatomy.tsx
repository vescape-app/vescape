import { useEffect, useRef, useState } from 'react'

import type { Faults } from '../../board.ts'
import type { ScenarioName, VirtualBoardState } from '../../control.ts'
import { WRITE_MODES, useRideInput, useServer, useTrackCanvas } from '../app.tsx'
import {
  CellBank,
  ConnectPopover,
  HeelHoldPad,
  ImuControlsBlock,
  LinkControlsBlock,
  PowerControlsBlock,
  ScenariosPopover,
  ScrubNumber,
  ThermalControlsBlock,
  TrafficPopover,
  WRITE_MODE_SHORT,
  clamp,
  cleanText,
  isEngaged,
  isFaultState,
  stateLabel,
  tempTone,
} from './neon-shared.tsx'

type AnatomyPopover =
  null | 'connect' | 'scenarios' | 'traffic' | 'link' | 'thermal' | 'imu' | 'power'

function heatColor(tempC: number, warn: number, bad: number): string {
  if (tempC >= bad) return '#ff5d5d'
  if (tempC >= warn) return '#f5b53d'
  return '#3ddc97'
}

function MicroTrack({ state }: { state: VirtualBoardState }) {
  const { canvas, clear } = useTrackCanvas(state)
  return (
    <div
      className="neon-micro-track"
      title="Live heading-up motion track (click to clear)"
      onClick={clear}
    >
      <canvas ref={canvas} aria-label="mini motion track" />
    </div>
  )
}

function HubMotorGraphic(props: {
  speedKmh: number
  dutyPct: number
  motorTempC: number
  motorCurrentA: number
  engaged: boolean
  onWheelDrive: (throttle: number, carve: number) => void
  onOpenThermal: () => void
}) {
  const spokesRef = useRef<SVGGElement>(null)
  const speedRef = useRef(props.speedKmh)
  speedRef.current = props.speedKmh
  const dragRef = useRef<{ ox: number; oy: number; active: boolean; moved: boolean } | null>(null)
  const lastSendRef = useRef(0)

  useEffect(() => {
    let raf = 0
    let angle = 0
    let lastMs = performance.now()
    const tick = (nowMs: number) => {
      raf = requestAnimationFrame(tick)
      const dtS = Math.min(0.1, (nowMs - lastMs) / 1000)
      lastMs = nowMs
      const speedMps = speedRef.current / 3.6
      angle = (angle + (speedMps * dtS * 180) / (Math.PI * 0.14)) % 360
      spokesRef.current?.setAttribute('transform', `rotate(${angle.toFixed(1)})`)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])

  const duty = clamp(Math.abs(props.dutyPct), 0, 100)
  const circumference = 2 * Math.PI * 66
  const dashOffset = circumference * (1 - duty / 100)
  const statorGlow = heatColor(props.motorTempC, 80, 100)
  const dutyColor = duty >= 80 ? '#f5b53d' : props.engaged ? '#3ddc97' : '#64748b'

  const onPointerDown = (event: React.PointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = { ox: event.clientX, oy: event.clientY, active: true, moved: false }
  }

  const onPointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current
    if (!drag?.active) return
    const dx = event.clientX - drag.ox
    const dy = event.clientY - drag.oy
    if (Math.hypot(dx, dy) > 5) drag.moved = true
    if (!drag.moved) return
    const now = performance.now()
    if (now - lastSendRef.current < 40) return
    lastSendRef.current = now
    const throttle = Math.round(clamp(-dy / 65, -1, 1) * 100) / 100
    const carve = Math.round(clamp(dx / 65, -1, 1) * 100) / 100
    props.onWheelDrive(throttle, carve)
  }

  const onPointerUp = () => {
    const drag = dragRef.current
    dragRef.current = null
    if (!drag) return
    if (drag.moved) props.onWheelDrive(0, 0)
    else props.onOpenThermal()
  }

  return (
    <svg
      className="neon-hub-svg"
      viewBox="-84 -84 168 168"
      aria-label="Interactive hub motor: drag up/down to throttle, left/right to carve, click for thermal"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        if (dragRef.current?.moved) props.onWheelDrive(0, 0)
        dragRef.current = null
      }}
    >
      <circle r="66" fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="6" />
      <circle
        r="66"
        fill="none"
        stroke={dutyColor}
        strokeWidth="6"
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={dashOffset}
        transform="rotate(-90)"
      />
      <circle r="56" fill="#11161d" stroke="#252e3a" strokeWidth="10" />
      <circle r="56" fill="none" stroke="#1b232e" strokeWidth="10" strokeDasharray="5 5" />
      <circle r="44" fill="#0c1016" stroke="#364152" strokeWidth="2" />
      <g ref={spokesRef}>
        {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => (
          <line
            key={deg}
            x1="18"
            y1="0"
            x2="42"
            y2="0"
            stroke="#475569"
            strokeWidth="2.5"
            strokeLinecap="round"
            transform={`rotate(${deg})`}
          />
        ))}
      </g>
      <circle r="24" fill={`${statorGlow}24`} stroke={statorGlow} strokeWidth="2.2" />
      <circle
        r="17"
        fill="#0d1118"
        stroke={`${statorGlow}99`}
        strokeWidth="1.5"
        strokeDasharray="3 3"
      />
      <text
        y="-2"
        textAnchor="middle"
        fill="#f1f5f9"
        fontSize="14"
        fontWeight="700"
        fontFamily="ui-monospace, monospace"
      >
        {Math.abs(props.speedKmh).toFixed(1)}
      </text>
      <text y="10" textAnchor="middle" fill="#94a3b8" fontSize="7.5" fontWeight="600">
        KM/H
      </text>
    </svg>
  )
}

function RoadbedControl(props: {
  slopePct: number
  bumpsDeg: number
  imuNoiseDeg: number
  speedKmh: number
  onSlopeChange: (slopePct: number) => void
  onTexture: (bumpsDeg: number, imuNoiseDeg: number) => void
}) {
  const dragRef = useRef<{ startY: number; startSlope: number } | null>(null)
  const angleDeg = -Math.atan(props.slopePct / 100) * (180 / Math.PI) * 1.4
  const bumpy = props.bumpsDeg > 0

  return (
    <div className="neon-roadbed">
      <div
        className="neon-roadbed-stage"
        title="Drag vertically to tilt slope (-20% to +20%), double-click to level"
        onDoubleClick={() => props.onSlopeChange(0)}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          dragRef.current = { startY: e.clientY, startSlope: props.slopePct }
        }}
        onPointerMove={(e) => {
          const drag = dragRef.current
          if (!drag) return
          const dy = drag.startY - e.clientY
          const next = clamp(Math.round(drag.startSlope + dy / 4), -20, 20)
          if (next !== props.slopePct) props.onSlopeChange(next)
        }}
        onPointerUp={() => {
          dragRef.current = null
        }}
        onPointerCancel={() => {
          dragRef.current = null
        }}
      >
        <svg viewBox="-90 -22 180 44" className="neon-roadbed-svg">
          <g transform={`rotate(${angleDeg.toFixed(1)})`}>
            {bumpy ? (
              <path
                d="M -84 4 Q -72 -4 -60 4 T -36 4 T -12 4 T 12 4 T 36 4 T 60 4 T 84 4"
                fill="none"
                stroke="#f5b53d"
                strokeWidth="3"
                strokeLinecap="round"
              />
            ) : (
              <line
                x1="-84"
                y1="4"
                x2="84"
                y2="4"
                stroke="#3ddc97"
                strokeWidth="3"
                strokeLinecap="round"
              />
            )}
            <line
              x1="-76"
              y1="11"
              x2="76"
              y2="11"
              stroke="rgba(148,163,184,0.35)"
              strokeWidth="2"
              strokeDasharray="8 10"
            />
          </g>
        </svg>
        <div className="neon-roadbed-label">
          <span>SLOPE</span>
          <b className={Math.abs(props.slopePct) >= 10 ? 'neon-c-warn' : ''}>
            {props.slopePct > 0 ? '+' : ''}
            {props.slopePct}%
          </b>
        </div>
      </div>
      <div className="neon-texture-row">
        <button
          type="button"
          className={`neon-mini-chip ${props.bumpsDeg === 0 && props.imuNoiseDeg === 0 ? 'on' : ''}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => props.onTexture(0, 0)}
        >
          Smooth
        </button>
        <button
          type="button"
          className={`neon-mini-chip ${props.bumpsDeg > 0 && props.bumpsDeg < 5 ? 'warn' : ''}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => props.onTexture(3, 0.2)}
        >
          Gravel
        </button>
        <button
          type="button"
          className={`neon-mini-chip ${props.bumpsDeg >= 5 ? 'warn' : ''}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => props.onTexture(6, 0.4)}
        >
          Cobbles
        </button>
      </div>
    </div>
  )
}

function GyroGimbal(props: {
  pitchDeg: number
  rollDeg: number
  pinnedPitch: number | null
  pinnedRoll: number | null
  bumpsDeg: number
  imuNoiseDeg: number
  onPin: (pitchDeg: number | null, rollDeg: number | null) => void
  onOpenImu: () => void
}) {
  const boxRef = useRef<HTMLDivElement>(null)
  const dragging = useRef(false)
  const pinned = props.pinnedPitch != null || props.pinnedRoll != null

  const updateFromPointer = (clientX: number, clientY: number) => {
    const el = boxRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const nx = clamp((clientX - rect.left) / rect.width, 0, 1) * 2 - 1
    const ny = clamp((clientY - rect.top) / rect.height, 0, 1) * 2 - 1
    const roll = Math.round(nx * 65)
    const pitch = Math.round(-ny * 35)
    props.onPin(pitch, roll)
  }

  const px = 50 + clamp(props.rollDeg / 65, -1, 1) * 42
  const py = 50 - clamp(props.pitchDeg / 35, -1, 1) * 42

  return (
    <div className="neon-gyro-wrap">
      <div className="neon-sub-head">
        <span>IMU GYRO</span>
        {pinned ? (
          <button
            type="button"
            className="neon-mini-chip warn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => props.onPin(null, null)}
          >
            PINNED · Release
          </button>
        ) : (
          <button
            type="button"
            className="neon-mini-chip"
            onMouseDown={(e) => e.preventDefault()}
            onClick={props.onOpenImu}
          >
            LIVE · Tune
          </button>
        )}
      </div>
      <div
        ref={boxRef}
        className={`neon-gyro-pad ${pinned ? 'pinned' : ''}`}
        title="Drag to pin fixed pitch & roll, double-click to release to live physics"
        onDoubleClick={() => props.onPin(null, null)}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          dragging.current = true
          updateFromPointer(e.clientX, e.clientY)
        }}
        onPointerMove={(e) => {
          if (dragging.current) updateFromPointer(e.clientX, e.clientY)
        }}
        onPointerUp={() => {
          dragging.current = false
        }}
        onPointerCancel={() => {
          dragging.current = false
        }}
      >
        <div className="neon-gyro-cross-h" />
        <div className="neon-gyro-cross-v" />
        <div
          className="neon-gyro-horizon"
          style={{
            transform: `rotate(${clamp(props.rollDeg, -60, 60)}deg) translateY(${clamp(props.pitchDeg * 0.9, -24, 24)}px)`,
          }}
        />
        <div
          className={`neon-gyro-puck ${pinned ? 'pinned' : ''}`}
          style={{ left: `${px}%`, top: `${py}%` }}
        />
      </div>
      <div className="neon-gyro-nums">
        <span>
          P{' '}
          <b>
            {props.pitchDeg > 0 ? '+' : ''}
            {props.pitchDeg.toFixed(1)}°
          </b>
        </span>
        <span>
          R{' '}
          <b>
            {props.rollDeg > 0 ? '+' : ''}
            {props.rollDeg.toFixed(1)}°
          </b>
        </span>
        {(props.bumpsDeg > 0 || props.imuNoiseDeg > 0) && (
          <span className="neon-c-warn">
            ±{props.bumpsDeg}°/{props.imuNoiseDeg}°
          </span>
        )}
      </div>
    </div>
  )
}

export function AnatomyPrototype() {
  const { state, online, send } = useServer()
  const controls = useRideInput(send, state)
  const [popover, setPopover] = useState<AnatomyPopover>(null)
  const [launchMsg, setLaunchMsg] = useState<string | null>(null)
  const rfTrackRef = useRef<HTMLDivElement>(null)
  const socBarRef = useRef<HTMLDivElement>(null)
  const rfDragRef = useRef(false)
  const socDragRef = useRef(false)
  const [rfDistancePct, setRfDistancePct] = useState(28)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPopover(null)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])

  const inRange = state?.board.faults.inRange ?? true
  useEffect(() => {
    if (!rfDragRef.current) {
      setRfDistancePct((prev) => {
        if (!inRange && prev < 72) return 86
        if (inRange && prev >= 72) return 28
        return prev
      })
    }
  }, [inRange])

  if (!state) return <main className="neon-loading">Connecting to virtual board…</main>

  const { ride, board, settings, overrides, input } = state
  const faults = board.faults
  const mounted = input.leftPad || input.rightPad
  const engaged = isEngaged(ride.state)
  const faulted = isFaultState(ride.state)
  const setFaults = (next: Partial<Faults>) => send({ type: 'faults', faults: next })

  const updateRfByPointer = (clientX: number) => {
    const el = rfTrackRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const pct = clamp(((clientX - rect.left) / rect.width) * 100, 12, 92)
    setRfDistancePct(pct)
    const nextInRange = pct < 72
    if (nextInRange !== faults.inRange) setFaults({ inRange: nextInRange })
  }

  const updateSocByPointer = (clientX: number) => {
    const el = socBarRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const soc = clamp((clientX - rect.left) / rect.width, 0, 1)
    send({ type: 'soc', soc: Math.round(soc * 100) / 100 })
  }

  const quickLaunch = async (target: 'android' | 'ios') => {
    setLaunchMsg(`Opening ${target}…`)
    try {
      const response = await fetch(`/api/launch/${target}`, { method: 'POST' })
      const body = (await response.json()) as { launched?: string[]; error?: string }
      setLaunchMsg(body.error ?? `Opened on ${body.launched?.join(', ')}`)
    } catch (error) {
      setLaunchMsg(String(error))
    }
    setTimeout(() => setLaunchMsg(null), 3200)
  }

  const copyAppLink = async () => {
    const link = state.links.lan ?? state.links.local
    try {
      await navigator.clipboard.writeText(link)
      setLaunchMsg('Copied app link')
    } catch {
      setLaunchMsg(link)
    }
    setTimeout(() => setLaunchMsg(null), 2400)
  }

  const toggleWeakCell = (idx: number) => {
    const nextWeak = overrides.weakCell === idx ? null : idx
    send({
      type: 'overrides',
      overrides: {
        weakCell: nextWeak,
        weakCellSagMv: nextWeak != null ? overrides.weakCellSagMv || 180 : 0,
      },
    })
  }

  const handleScenario = (name: ScenarioName) => send({ type: 'scenario', name })

  const rfHasNoise =
    faults.latencyMs > 0 ||
    faults.jitterMs > 0 ||
    faults.dropPercent > 0 ||
    faults.corruptPercent > 0 ||
    faults.fragmentBytes > 0 ||
    faults.refuseConnects > 0 ||
    faults.handshakeDelayMs > 0

  return (
    <div className="neon-root neon-anat-root" onMouseDown={() => setPopover(null)}>
      <header className="neon-anat-top" onMouseDown={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="neon-chip-btn neon-brand-chip"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setPopover((p) => (p === 'connect' ? null : 'connect'))}
        >
          <span className={`neon-dot ${online ? 'ok' : 'bad'}`} />
          <span className={`neon-dot ${board.attached ? 'ok' : 'muted'}`} />
          <b>{state.hardware.deviceName}</b>
          <em>
            {cleanText(state.hardware.firmware, 'fw?')} ·{' '}
            {cleanText(state.hardware.refloatVersion, 'refloat')} ·{' '}
            {String(state.hardware.transport)}
          </em>
        </button>

        <div className="neon-anat-top-right">
          <button
            type="button"
            className="neon-chip-btn cyan"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => send({ type: 'cool-down' })}
          >
            ❄ Cool
          </button>
          <button
            type="button"
            className="neon-chip-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setPopover((p) => (p === 'scenarios' ? null : 'scenarios'))}
          >
            Scenarios
          </button>
          <button
            type="button"
            className={`neon-chip-btn ${board.counts.dropped > 0 || board.counts.corrupted > 0 ? 'warn' : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setPopover((p) => (p === 'traffic' ? null : 'traffic'))}
          >
            Wiretap · {board.counts.rx}/{board.counts.tx}
          </button>
          <button
            type="button"
            className="neon-chip-btn warn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={controls.reset}
          >
            Reset <kbd>R</kbd>
          </button>
        </div>
      </header>

      <main className="neon-anat-stage" onMouseDown={(e) => e.stopPropagation()}>
        <section
          className={`neon-part neon-part-rf ${!faults.inRange ? 'fault' : board.link === 'linked' ? 'ok' : 'warn'}`}
        >
          <div className="neon-part-head">
            <div className="neon-part-title">
              <span className="neon-part-tag">RF LINK</span>
              <span
                className={`neon-state-pill ${!faults.inRange ? 'bad' : board.link === 'linked' ? 'ok' : 'warn'}`}
              >
                {!faults.inRange ? 'OUT OF RANGE' : board.link}
              </span>
              {rfHasNoise && (
                <span className="neon-noise-summary">
                  {faults.latencyMs > 0 ? `${faults.latencyMs}ms ` : ''}
                  {faults.jitterMs > 0 ? `±${faults.jitterMs}ms ` : ''}
                  {faults.dropPercent > 0 ? `${faults.dropPercent}%drop ` : ''}
                  {faults.corruptPercent > 0 ? `${faults.corruptPercent}%crc ` : ''}
                  {faults.fragmentBytes > 0 ? `${faults.fragmentBytes}B ` : ''}
                  {faults.refuseConnects > 0 ? `refuse:${faults.refuseConnects} ` : ''}
                  {faults.handshakeDelayMs > 0 ? `hs:${faults.handshakeDelayMs}ms` : ''}
                </span>
              )}
            </div>
            <div className="neon-part-actions">
              <button
                type="button"
                className="neon-mini-chip warn"
                title="Drop active link immediately (L)"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => send({ type: 'drop-link' })}
              >
                ✂ Drop Link (L)
              </button>
              <button
                type="button"
                className={`neon-mini-chip ${rfHasNoise ? 'warn' : ''}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setPopover((p) => (p === 'link' ? null : 'link'))}
              >
                RF Faults
              </button>
              <button
                type="button"
                className="neon-mini-chip"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setPopover((p) => (p === 'traffic' ? null : 'traffic'))}
              >
                Wiretap
              </button>
            </div>
          </div>

          <div className="neon-rf-corridor-row">
            <div className="neon-rf-antenna" title="Board BLE Antenna">
              <div
                className={`neon-rf-waves ${faults.inRange && board.link === 'linked' ? 'live' : ''}`}
              />
              <span>BLE TX</span>
            </div>

            <div
              ref={rfTrackRef}
              className={`neon-rf-track ${!faults.inRange ? 'blocked' : ''}`}
              title="Drag the phone left/right past the range boundary to move out of range"
              onPointerDown={(e) => {
                if (e.button !== 0) return
                e.currentTarget.setPointerCapture(e.pointerId)
                rfDragRef.current = true
                updateRfByPointer(e.clientX)
              }}
              onPointerMove={(e) => {
                if (rfDragRef.current) updateRfByPointer(e.clientX)
              }}
              onPointerUp={() => {
                rfDragRef.current = false
              }}
              onPointerCancel={() => {
                rfDragRef.current = false
              }}
            >
              <div
                className={`neon-rf-beam ${faults.inRange && board.link === 'linked' ? 'flowing' : ''} ${rfHasNoise ? 'noisy' : ''}`}
              />
              <div className="neon-rf-limit">
                <span>RANGE LIMIT</span>
              </div>
              <div
                className={`neon-phone-puck ${faults.inRange ? 'in' : 'out'}`}
                style={{ left: `${rfDistancePct}%` }}
              >
                <span>📱 {board.attached ? (board.platform ?? 'app') : 'phone'}</span>
              </div>
            </div>

            <div className="neon-rf-connect-btns">
              <button
                type="button"
                className="neon-mini-chip on"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void quickLaunch('android')}
              >
                Android
              </button>
              <button
                type="button"
                className="neon-mini-chip"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void quickLaunch('ios')}
              >
                iOS
              </button>
              <button
                type="button"
                className="neon-mini-chip"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void copyAppLink()}
              >
                Copy
              </button>
            </div>
          </div>

          <div className="neon-rf-foot">
            <span>
              rx <b>{board.counts.rx}</b> · tx <b>{board.counts.tx}</b> · drop{' '}
              <b className={board.counts.dropped > 0 ? 'neon-c-warn' : ''}>
                {board.counts.dropped}
              </b>{' '}
              · crc{' '}
              <b className={board.counts.corrupted > 0 ? 'neon-c-bad' : ''}>
                {board.counts.corrupted}
              </b>
            </span>
            {launchMsg && <span className="neon-c-cyan">{launchMsg}</span>}
          </div>
        </section>

        <div className="neon-bus-row" aria-hidden="true">
          <div className={`neon-bus-wire ${board.link === 'linked' ? 'active' : ''}`}>
            <span>UART / BLE</span>
          </div>
          <div className={`neon-bus-wire ${Math.abs(ride.motorCurrentA) > 1 ? 'power' : ''}`}>
            <span>3-PHASE {Math.abs(ride.motorCurrentA).toFixed(0)}A</span>
          </div>
          <div className={`neon-bus-wire ${mounted ? 'active' : ''}`}>
            <span>IMU · ADC</span>
          </div>
        </div>

        <div className="neon-anat-core">
          <section className="neon-part neon-part-vesc">
            <div className="neon-part-head">
              <span className="neon-part-tag">VESC CONTROLLER</span>
              <button
                type="button"
                className={`neon-mini-chip ${ride.mode === 'replay' ? 'violet' : 'on'}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() =>
                  send({ type: 'mode', mode: ride.mode === 'live' ? 'replay' : 'live' })
                }
              >
                {ride.mode === 'live'
                  ? 'LIVE'
                  : `REPLAY ${(ride.replayPositionMs / 1000).toFixed(0)}/${(ride.replayDurationMs / 1000).toFixed(0)}s`}
              </button>
            </div>

            <button
              type="button"
              className={`neon-heatsink ${tempTone(ride.mosfetTempC, 60, 75)}`}
              title="Click to tune controller heat, ambient & heat multiplier"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setPopover((p) => (p === 'thermal' ? null : 'thermal'))}
            >
              <div className="neon-heatsink-fins">
                <span />
                <span />
                <span />
                <span />
                <span />
              </div>
              <div className="neon-heatsink-data">
                <span>MOSFET HEATSINK</span>
                <strong>{ride.mosfetTempC.toFixed(1)} °C</strong>
                <em>
                  {settings.heatMultiplier > 1 ? `×${settings.heatMultiplier} · ` : ''}
                  amb {settings.ambientC}°
                  {overrides.mosfetTempOffsetC > 0 ? ` · +${overrides.mosfetTempOffsetC}°` : ''}
                </em>
              </div>
            </button>

            <div className="neon-eeprom">
              <div className="neon-sub-head">
                <span>CONFIG EEPROM</span>
                <em>held [{board.heldConfig.join(',') || '—'}]</em>
              </div>
              <div className="neon-eeprom-pins">
                {WRITE_MODES.map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    className={`neon-pin-btn ${faults.configWrite === mode ? 'active' : ''}`}
                    title={`Next config write: ${mode}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setFaults({ configWrite: mode })}
                  >
                    {WRITE_MODE_SHORT[mode]}
                  </button>
                ))}
              </div>
            </div>

            <div className="neon-pcb-bottom">
              <div className="neon-lights-box" title={`lightsBits = ${board.lightsBits}`}>
                <span>LIGHTS 0x{board.lightsBits.toString(16).padStart(2, '0')}</span>
                <div className="neon-led-row">
                  {[7, 6, 5, 4, 3, 2, 1, 0].map((bit) => (
                    <span
                      key={bit}
                      className={`neon-led ${(board.lightsBits & (1 << bit)) !== 0 ? 'on' : ''}`}
                    />
                  ))}
                </div>
              </div>
              <ScrubNumber
                label="Fault Pin"
                value={overrides.faultCode}
                min={0}
                max={255}
                nullable
                tone={overrides.faultCode != null ? 'bad' : undefined}
                onChange={(v) => send({ type: 'overrides', overrides: { faultCode: v } })}
              />
            </div>
          </section>

          <section className="neon-part neon-part-motor">
            <div className="neon-part-head">
              <span className="neon-part-tag">HUB MOTOR</span>
              <div className="neon-motor-badges">
                <span className={ride.dutyPct >= 80 ? 'neon-c-warn' : ''}>
                  duty {ride.dutyPct}%
                </span>
                <span>{ride.motorCurrentA.toFixed(1)} A</span>
                <button
                  type="button"
                  className={`neon-mini-chip ${tempTone(ride.motorTempC, 80, 100)}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setPopover((p) => (p === 'thermal' ? null : 'thermal'))}
                >
                  {ride.motorTempC.toFixed(1)}°C
                </button>
              </div>
            </div>

            <div className="neon-motor-hero">
              <HubMotorGraphic
                speedKmh={ride.speedKmh}
                dutyPct={ride.dutyPct}
                motorTempC={ride.motorTempC}
                motorCurrentA={ride.motorCurrentA}
                engaged={engaged}
                onWheelDrive={(throttle, carve) =>
                  send({ type: 'input', input: { throttle, carve } })
                }
                onOpenThermal={() => setPopover((p) => (p === 'thermal' ? null : 'thermal'))}
              />
              <div className="neon-motor-side">
                <MicroTrack state={state} />
                <div className="neon-odo-box">
                  <span>{ride.odometerKm.toFixed(2)} km</span>
                  <span>{ride.headingDeg.toFixed(0)}° HDG</span>
                </div>
              </div>
            </div>

            <RoadbedControl
              slopePct={settings.slopePct}
              bumpsDeg={overrides.bumpsDeg}
              imuNoiseDeg={overrides.imuNoiseDeg}
              speedKmh={ride.speedKmh}
              onSlopeChange={(slopePct) => send({ type: 'settings', settings: { slopePct } })}
              onTexture={(bumpsDeg, imuNoiseDeg) =>
                send({ type: 'overrides', overrides: { bumpsDeg, imuNoiseDeg } })
              }
            />
          </section>

          <section className="neon-part neon-part-deck">
            <div className="neon-part-head">
              <span className="neon-part-tag">DECK & IMU</span>
              <span className={`neon-state-pill ${faulted ? 'bad' : engaged ? 'ok' : 'warn'}`}>
                {stateLabel(ride.state)}
              </span>
            </div>

            <div className="neon-deck-pads">
              <div className="neon-deck-pad-row">
                <HeelHoldPad
                  side="left"
                  active={input.leftPad}
                  code="KeyQ"
                  hold={controls.hold}
                  label="LEFT PAD (Q)"
                />
                <HeelHoldPad
                  side="right"
                  active={input.rightPad}
                  code="KeyE"
                  hold={controls.hold}
                  label="RIGHT PAD (E)"
                />
              </div>
              <div className="neon-deck-mount-row">
                <button
                  type="button"
                  className={`neon-mount-btn ${mounted ? 'on' : ''}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={controls.toggleMount}
                >
                  {mounted ? 'Step off' : 'Step on'} <kbd>Space</kbd>
                </button>
                <span className="neon-switch-tag">
                  SW: <b>{['off', 'half', 'full'][ride.switchState] ?? ride.switchState}</b>
                </span>
              </div>
            </div>

            <GyroGimbal
              pitchDeg={ride.pitchDeg}
              rollDeg={ride.rollDeg}
              pinnedPitch={overrides.pitchDeg}
              pinnedRoll={overrides.rollDeg}
              bumpsDeg={overrides.bumpsDeg}
              imuNoiseDeg={overrides.imuNoiseDeg}
              onPin={(pitchDeg, rollDeg) =>
                send({ type: 'overrides', overrides: { pitchDeg, rollDeg } })
              }
              onOpenImu={() => setPopover((p) => (p === 'imu' ? null : 'imu'))}
            />

            <div className="neon-deck-foot">
              <ScrubNumber
                label="Rider"
                value={settings.riderKg}
                min={40}
                max={140}
                unit=" kg"
                onChange={(v) => send({ type: 'settings', settings: { riderKg: v ?? 80 } })}
              />
            </div>
          </section>
        </div>

        <div className="neon-bus-row neon-bus-pack" aria-hidden="true">
          <div
            className={`neon-bus-wire ${settings.chargerA > 0 ? 'charge' : Math.abs(ride.batteryCurrentA) > 1 ? 'power' : ''}`}
          >
            <span>
              DC BUS · {ride.batteryVoltageV.toFixed(1)}V ·{' '}
              {ride.batteryCurrentA < 0 ? 'CHARGE ' : ''}
              {Math.abs(ride.batteryCurrentA).toFixed(1)}A
            </span>
          </div>
          <div className={`neon-bus-wire ${faults.bmsEnabled ? 'active' : 'off'}`}>
            <span>CAN / BMS {faults.bmsEnabled ? 'OK' : 'OPEN'}</span>
          </div>
        </div>

        <section className="neon-part neon-part-pack">
          <div className="neon-part-head">
            <div className="neon-part-title">
              <span className="neon-part-tag">BATTERY PACK</span>
              <b className="neon-pack-v">{ride.batteryVoltageV.toFixed(1)} V</b>
              <span className={ride.batteryCurrentA < 0 ? 'neon-c-cyan' : ''}>
                {ride.batteryCurrentA < 0 ? '⚡ ' : ''}
                {ride.batteryCurrentA.toFixed(1)} A
              </span>
              {overrides.weakCell != null && (
                <span className="neon-weak-alert">
                  WEAK CELL #{overrides.weakCell + 1} (−{overrides.weakCellSagMv} mV)
                </span>
              )}
            </div>
            <div className="neon-part-actions">
              <button
                type="button"
                className="neon-mini-chip"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setPopover((p) => (p === 'power' ? null : 'power'))}
              >
                Pack Spec ({settings.cells}S · {settings.capacityAh}Ah)
              </button>
            </div>
          </div>

          <div className="neon-pack-body">
            <div className={`neon-charge-port ${settings.chargerA > 0 ? 'plugged' : ''}`}>
              <button
                type="button"
                className="neon-plug-btn"
                title="Click to plug/unplug charger"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() =>
                  send({ type: 'settings', settings: { chargerA: settings.chargerA > 0 ? 0 : 4 } })
                }
              >
                <span className="neon-plug-icon">⚡</span>
                <b>{settings.chargerA > 0 ? 'CHARGING' : 'PLUG IN'}</b>
              </button>
              <ScrubNumber
                label="Amps"
                value={settings.chargerA}
                min={0}
                max={10}
                step={0.5}
                unit=" A"
                tone={settings.chargerA > 0 ? 'cyan' : undefined}
                onChange={(v) => send({ type: 'settings', settings: { chargerA: v ?? 0 } })}
              />
            </div>

            <div className="neon-pack-core">
              <div
                ref={socBarRef}
                className="neon-soc-bar"
                title="Click or drag across the pack bar to set SoC directly (0–100%)"
                onPointerDown={(e) => {
                  if (e.button !== 0) return
                  e.currentTarget.setPointerCapture(e.pointerId)
                  socDragRef.current = true
                  updateSocByPointer(e.clientX)
                }}
                onPointerMove={(e) => {
                  if (socDragRef.current) updateSocByPointer(e.clientX)
                }}
                onPointerUp={() => {
                  socDragRef.current = false
                }}
                onPointerCancel={() => {
                  socDragRef.current = false
                }}
              >
                <div
                  className={`neon-soc-fill ${ride.soc < 0.15 ? 'bad' : settings.chargerA > 0 ? 'charging' : ''}`}
                  style={{ width: `${(ride.soc * 100).toFixed(1)}%` }}
                />
                <span className="neon-soc-label">
                  SoC {(ride.soc * 100).toFixed(1)}% · drag bar to set · click any cell below to
                  inject sag
                </span>
              </div>

              <CellBank
                voltages={ride.cellVoltages}
                weakCell={overrides.weakCell}
                bmsEnabled={faults.bmsEnabled}
                onSelectCell={toggleWeakCell}
              />

              {overrides.weakCell != null && (
                <div className="neon-weak-inline">
                  <ScrubNumber
                    label={`Cell #${overrides.weakCell + 1} Sag`}
                    value={overrides.weakCellSagMv}
                    min={0}
                    max={800}
                    step={10}
                    unit=" mV"
                    tone="bad"
                    onChange={(v) =>
                      send({ type: 'overrides', overrides: { weakCellSagMv: v ?? 0 } })
                    }
                  />
                  <button
                    type="button"
                    className="neon-mini-chip on"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() =>
                      send({ type: 'overrides', overrides: { weakCell: null, weakCellSagMv: 0 } })
                    }
                  >
                    Heal Cell
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              className={`neon-bms-board ${faults.bmsEnabled ? 'on' : 'off'}`}
              title="Click to toggle Smart BMS presence"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setFaults({ bmsEnabled: !faults.bmsEnabled })}
            >
              <span className="neon-bms-chip-dot" />
              <strong>SMART BMS</strong>
              <em>{faults.bmsEnabled ? 'ONLINE' : 'REMOVED'}</em>
            </button>
          </div>
        </section>
      </main>

      {popover === 'connect' && (
        <div className="neon-overlay-anchor top-left">
          <ConnectPopover state={state} online={online} onClose={() => setPopover(null)} />
        </div>
      )}

      {popover === 'scenarios' && (
        <div className="neon-overlay-anchor top-right">
          <ScenariosPopover
            state={state}
            onPick={handleScenario}
            onClose={() => setPopover(null)}
          />
        </div>
      )}

      {popover === 'traffic' && (
        <div className="neon-overlay-anchor top-right">
          <TrafficPopover state={state} onClose={() => setPopover(null)} />
        </div>
      )}

      {popover === 'link' && (
        <div className="neon-overlay-anchor top-right">
          <div className="neon-popover" onMouseDown={(e) => e.stopPropagation()}>
            <div className="neon-pop-head">
              <strong>RF Channel & Link Faults</strong>
              <button type="button" className="neon-icon-x" onClick={() => setPopover(null)}>
                ×
              </button>
            </div>
            <LinkControlsBlock state={state} send={send} />
          </div>
        </div>
      )}

      {popover === 'thermal' && (
        <div className="neon-overlay-anchor top-right">
          <div className="neon-popover" onMouseDown={(e) => e.stopPropagation()}>
            <div className="neon-pop-head">
              <strong>Thermal Bench</strong>
              <button type="button" className="neon-icon-x" onClick={() => setPopover(null)}>
                ×
              </button>
            </div>
            <ThermalControlsBlock state={state} send={send} />
          </div>
        </div>
      )}

      {popover === 'imu' && (
        <div className="neon-overlay-anchor top-right">
          <div className="neon-popover" onMouseDown={(e) => e.stopPropagation()}>
            <div className="neon-pop-head">
              <strong>IMU & Terrain</strong>
              <button type="button" className="neon-icon-x" onClick={() => setPopover(null)}>
                ×
              </button>
            </div>
            <ImuControlsBlock state={state} send={send} />
          </div>
        </div>
      )}

      {popover === 'power' && (
        <div className="neon-overlay-anchor top-right">
          <div className="neon-popover" onMouseDown={(e) => e.stopPropagation()}>
            <div className="neon-pop-head">
              <strong>Battery Pack & Rider Spec</strong>
              <button type="button" className="neon-icon-x" onClick={() => setPopover(null)}>
                ×
              </button>
            </div>
            <PowerControlsBlock state={state} send={send} />
          </div>
        </div>
      )}
    </div>
  )
}
