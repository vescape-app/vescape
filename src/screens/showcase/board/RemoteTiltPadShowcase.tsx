import { useMemo, useState } from 'react'
import { RemoteTiltPad } from '@/modules/board/components/RemoteTiltPad'
import { RemoteTiltStick } from '@/modules/board/components/RemoteTiltStick'
import { tiltReturnScale } from '@/modules/board/lib/tiltReturnScale'
import type { TiltMode } from '@/modules/board/store/tiltModeStore'
import { Text } from '@/components/base/Text'
import { ShowcaseCard } from '@/components/dev/ShowcaseCard'
import { ChipRow, ToggleRow } from '@/components/dev/ShowcaseControls'
import type { RemoteTiltState } from 'vescape-core'

const KNOWN_SCALE = { limitDeg: 10, deadband: 0 }
const RELEASE_DELAY_MS = 2_000
const SIMULATED_SPEED_MPS = 6
const SENSOR_NOTE = 'Ground clearance sensor is controlling tilt.'
const RETURN_SCALES = {
  time: tiltReturnScale('time', 'km'),
  distance: tiltReturnScale('distance', 'km'),
}
const UNKNOWN_SCALE = { limitDeg: null, deadband: 0 }

export function RemoteTiltPadShowcase() {
  const [received, setReceived] = useState({ value: 128, count: 0 })
  const [slow, setSlow] = useState(true)
  const [connected, setConnected] = useState(true)
  const [sensorBound, setSensorBound] = useState(false)
  const [limitKnown, setLimitKnown] = useState(true)
  const [mode, setMode] = useState<TiltMode>('joystick')
  const native = useMemo(() => {
    let state: RemoteTiltState | null = null
    let startedAt = 0
    let from = 128
    let holdMs = 0
    const read = () => {
      if (state?.phase === 'decaying' && state.distanceDecay) {
        const { totalM } = state.distanceDecay
        const sinceReleaseMs = performance.now() - startedAt
        const travelledM = (Math.max(0, sinceReleaseMs - holdMs) / 1_000) * SIMULATED_SPEED_MPS
        if (travelledM >= totalM) return (state = null)
        return {
          ...state,
          value: 128 + (from - 128) * (1 - travelledM / totalM),
          distanceDecay: { delayMs: Math.max(0, holdMs - sinceReleaseMs), travelledM, totalM },
        }
      }
      if (state?.phase !== 'decaying' || !state.decay) return state
      const sinceReleaseMs = performance.now() - startedAt
      const elapsedMs = Math.max(0, sinceReleaseMs - holdMs)
      if (elapsedMs >= state.decay.totalMs) return (state = null)
      return {
        ...state,
        value: 128 + (from - 128) * (1 - elapsedMs / state.decay.totalMs),
        decay: { ...state.decay, delayMs: Math.max(0, holdMs - sinceReleaseMs), elapsedMs },
      }
    }
    const delay = () => new Promise<void>((resolve) => setTimeout(resolve, slow ? 450 : 0))
    const release = (value: number, durationMs: number, delayMs: number) => {
      holdMs = delayMs
      from = value
      startedAt = performance.now()
      state =
        durationMs > 0
          ? { phase: 'decaying', value, decay: { delayMs, elapsedMs: 0, totalMs: durationMs } }
          : null
    }
    return {
      async readState() {
        return read()
      },
      async onChange(value: number) {
        await delay()
        state = { phase: 'holding', value }
        setReceived((previous) => ({ value, count: previous.count + 1 }))
        return true
      },
      async onLock(value: number) {
        await delay()
        state = { phase: 'locked', value }
        return true
      },
      async onRelease(value: number, durationMs: number) {
        await delay()
        release(value, durationMs, RELEASE_DELAY_MS)
        return true
      },
      async onReleaseOverDistance(value: number, totalM: number) {
        await delay()
        release(value, 0, RELEASE_DELAY_MS)
        if (totalM >= 1)
          state = {
            phase: 'decaying',
            value,
            distanceDecay: { delayMs: RELEASE_DELAY_MS, travelledM: 0, totalM },
          }
        return true
      },
      async onCancel() {
        await delay()
        release(read()?.value ?? 128, 600, 0)
        return true
      },
    }
  }, [slow])
  const stick = useMemo(
    () => ({
      boardConnected: connected,
      canCommand: connected && !sensorBound,
      readState: native.readState,
      lockRemoteTilt: native.onLock,
      stopRemoteTilt: native.onCancel,
    }),
    [connected, native, sensorBound],
  )
  const angleScale = limitKnown ? KNOWN_SCALE : UNKNOWN_SCALE

  return (
    <ShowcaseCard
      name="Remote Tilt"
      controls={
        <>
          <ChipRow
            label="Mode"
            options={['joystick', 'distance', 'time']}
            selected={mode}
            onSelect={(next) => setMode(next as TiltMode)}
          />
          <ToggleRow label="450ms command latency" value={slow} onToggle={setSlow} />
          <ToggleRow label="board angle limit known" value={limitKnown} onToggle={setLimitKnown} />
          <ToggleRow label="connected" value={connected} onToggle={setConnected} />
          <ToggleRow
            label="ground-clearance sensor bound (read-only)"
            value={sensorBound}
            onToggle={setSensorBound}
          />
        </>
      }
    >
      <Text>
        Simulated native received: {received.value}, {received.count} drag commands
      </Text>
      {mode === 'joystick' ? (
        <RemoteTiltStick
          key={String(slow)}
          control={stick}
          angleScale={angleScale}
          returnCaption={null}
          readOnlyLabel={sensorBound ? SENSOR_NOTE : null}
        />
      ) : (
        <RemoteTiltPad
          key={`${mode}-${slow}`}
          readState={native.readState}
          onChange={native.onChange}
          onLock={native.onLock}
          onRelease={mode === 'distance' ? native.onReleaseOverDistance : native.onRelease}
          onCancel={native.onCancel}
          connected={connected}
          angleScale={angleScale}
          returnScale={RETURN_SCALES[mode]}
          disabled={!connected && !sensorBound}
          readOnly={sensorBound}
          readOnlyLabel={SENSOR_NOTE}
        />
      )}
      {sensorBound ? (
        <Text>Drag is disabled and Cancel is replaced by the owner caption.</Text>
      ) : null}
    </ShowcaseCard>
  )
}
