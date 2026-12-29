import type { BackendStatus, BoardStatus, Faults, VirtualBoard } from './board.ts'
import { defaultFaults } from './board.ts'
import type { BoardHardware } from './profile.ts'
import type { RideInput, RideOverrides, RideSettings, RideSnapshot } from './ride.ts'
import { defaultOverrides } from './ride.ts'
import type { WorldControl, WorldSnapshot } from './world.ts'

export type Control =
  | { type: 'input'; input: Partial<RideInput> }
  | { type: 'settings'; settings: Partial<RideSettings> }
  | { type: 'overrides'; overrides: Partial<RideOverrides> }
  | { type: 'faults'; faults: Partial<Faults> }
  | { type: 'cruise'; speedKmh: number | null }
  | { type: 'drop-link' }
  | { type: 'cool-down' }
  | { type: 'mode'; mode: 'live' | 'replay' }
  | { type: 'soc'; soc: number }
  | { type: 'scenario'; name: ScenarioName }
  | { type: 'world'; control: WorldControl }

export const SCENARIOS = {
  reset: 'Healthy link, board standing still and cool, default settings',
  'flaky-link': 'Latency, jitter, 10% lost and 3% corrupted replies',
  'drop-and-refuse': 'Drop the link, then refuse the next 3 reconnects',
  'out-of-range': 'Board walks out of range until you bring it back',
  'slow-handshake': '4 s before the link becomes ready',
  'write-timeout': 'Config writes never get an ack',
  'write-unapplied': 'Config writes are acked but not applied',
  'write-ack-lost': 'Config writes are applied but the ack is lost',
  'write-drop-link': 'The link drops during the next config write',
  overheat: 'Heat builds 25x faster than normal',
  'weak-cell': 'Cell 4 sags hard under load',
  'rough-road': 'Random pitch and roll bumps while riding, plus IMU noise',
  charging: 'Charger plugged in at 4 A; SoC and voltage climb, current tapers near full',
} as const

export type ScenarioName = keyof typeof SCENARIOS

export interface AndroidPhone {
  serial: string
  name: string
  app: string | null
  debuggable: boolean
}

export interface VirtualBoardState {
  hardware: BoardHardware
  board: BoardStatus
  ride: RideSnapshot
  input: RideInput
  settings: RideSettings
  overrides: RideOverrides
  world: WorldSnapshot
  scenarios: typeof SCENARIOS
  links: { local: string; lan: string | null }
}

export function replayRefusal(backend: BackendStatus): string | null {
  return backend.kind === 'emulated'
    ? 'replay plays fixture telemetry; an emulated board answers from its firmware'
    : null
}

function scenario(name: ScenarioName, board: VirtualBoard): void {
  const { ride } = board
  Object.assign(board.faults, { ...defaultFaults(), inRange: board.faults.inRange })
  Object.assign(ride.overrides, defaultOverrides())
  ride.settings.heatMultiplier = 1
  ride.settings.chargerA = 0
  board.setInRange(name !== 'out-of-range')
  switch (name) {
    case 'out-of-range':
      return
    case 'reset':
      ride.reset()
      return
    case 'flaky-link':
      Object.assign(board.faults, {
        latencyMs: 80,
        jitterMs: 150,
        dropPercent: 10,
        corruptPercent: 3,
        fragmentBytes: 20,
      })
      return
    case 'drop-and-refuse':
      board.faults.refuseConnects = 3
      board.dropLink()
      return
    case 'slow-handshake':
      board.faults.handshakeDelayMs = 4000
      board.dropLink()
      return
    case 'write-timeout':
      board.faults.configWrite = 'timeout'
      return
    case 'write-unapplied':
      board.faults.configWrite = 'ack-not-applied'
      return
    case 'write-ack-lost':
      board.faults.configWrite = 'applied-ack-lost'
      return
    case 'write-drop-link':
      board.faults.configWrite = 'drop-link'
      return
    case 'overheat':
      ride.settings.heatMultiplier = 25
      return
    case 'weak-cell':
      Object.assign(ride.overrides, { weakCell: 3, weakCellSagMv: 180 })
      return
    case 'charging':
      ride.settings.chargerA = 4
      return
    case 'rough-road':
      Object.assign(ride.overrides, { bumpsDeg: 6, imuNoiseDeg: 0.4 })
      return
  }
}

export function applyControl(
  control: Control,
  board: VirtualBoard,
  applyWorld?: (control: WorldControl) => void,
): void {
  const { ride } = board
  switch (control.type) {
    case 'world':
      applyWorld?.(control.control)
      return
    case 'input':
      if (control.input.throttle && ride.cruising) ride.setCruise(null)
      Object.assign(ride.input, control.input)
      return
    case 'cruise':
      ride.setCruise(control.speedKmh)
      return
    case 'settings': {
      const { cells, ...rest } = control.settings
      Object.assign(ride.settings, rest)
      if (cells != null) ride.setCells(cells)
      return
    }
    case 'overrides':
      Object.assign(ride.overrides, control.overrides)
      return
    case 'faults': {
      const { inRange, ...rest } = control.faults
      Object.assign(board.faults, rest)
      if (inRange != null) board.setInRange(inRange)
      return
    }
    case 'drop-link':
      board.dropLink()
      return
    case 'cool-down':
      ride.coolDown()
      return
    case 'mode': {
      if (control.mode === 'live') return ride.startLive()
      const refusal = replayRefusal(board.backend.status())
      if (refusal) throw new Error(refusal)
      ride.startReplay()
      return
    }
    case 'soc':
      ride.setSoc(control.soc)
      return
    case 'scenario':
      if (control.name in SCENARIOS) scenario(control.name, board)
      return
  }
}
