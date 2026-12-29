import { beforeEach, describe, expect, test } from 'bun:test'

import type { AppPort, ServerMessage, Topology } from './board.ts'
import {
  FixtureBackend,
  LINK_LOST_STATUS,
  GATT_ERROR_STATUS,
  VirtualBoard,
  parseTopology,
  profileTopology,
  seededRandom,
} from './board.ts'
import { BOARD_COMMANDS, runBoardLine } from './commands.ts'
import { SCENARIOS, applyControl, type VirtualBoardState } from './control.ts'
import type { BoardProfile } from './profile.ts'
import { loadRecording } from './profile.ts'
import {
  COMM_CUSTOM_APP_DATA,
  COMM_FORWARD_CAN,
  COMM_GET_CUSTOM_CONFIG,
  COMM_FW_VERSION,
  COMM_GET_MCCONF,
  COMM_PING_CAN,
  COMM_SET_CUSTOM_CONFIG,
  COMM_SHUTDOWN,
  FrameReassembler,
  REFLOAT_GET_ALLDATA,
  REFLOAT_MAGIC,
  encodeFrame,
  parseFwVersion,
  putFloat32Auto,
  readFloat32Auto,
} from './protocol.ts'
import { RUN_STATE, RideModel } from './ride.ts'

const profile: BoardProfile = await loadRecording('replay-thor301')

class FakeApp implements AppPort {
  readonly messages: ServerMessage[] = []
  private readonly rx = new FrameReassembler()
  readonly replies: Uint8Array[] = []

  text(message: ServerMessage): void {
    this.messages.push(message)
  }

  binary(bytes: Uint8Array): void {
    this.replies.push(...this.rx.feed(bytes))
  }
}

function fixtureBoard(topology: Topology = profileTopology(profile)): VirtualBoard {
  const ride = new RideModel(profile)
  return new VirtualBoard({
    id: 'vb:test',
    name: 'Test',
    topology,
    backend: new FixtureBackend(profile, ride),
    ride,
    random: seededRandom(1),
  })
}

async function poweredBoard(topology?: Topology): Promise<VirtualBoard> {
  const board = fixtureBoard(topology)
  await board.setPowered(true)
  return board
}

function request(payload: number[]): Uint8Array {
  return encodeFrame(Uint8Array.from([COMM_FORWARD_CAN, 98, ...payload]))
}

async function settle(ms = 5): Promise<void> {
  await Bun.sleep(ms)
}

function rideFor(seconds: number, ride: RideModel) {
  for (let i = 0; i < seconds * 50; i++) ride.step(20)
}

describe('frame codec', () => {
  test('reassembles short and long frames split across writes', () => {
    const stream = Uint8Array.from([
      ...encodeFrame(Uint8Array.of(1, 2, 3)),
      ...encodeFrame(new Uint8Array(300).fill(7)),
    ])
    const reassembler = new FrameReassembler()
    const packets: Uint8Array[] = []
    for (let offset = 0; offset < stream.length; offset += 7)
      packets.push(...reassembler.feed(stream.slice(offset, offset + 7)))
    expect(packets.map((packet) => packet.length)).toEqual([3, 300])
  })

  test('float32 auto encoding round-trips the odometer', () => {
    const bytes = new Uint8Array(4)
    for (const value of [0, 1, 1234.5, 98765.25, -3.5]) {
      putFloat32Auto(bytes, 0, value)
      expect(readFloat32Auto(bytes, 0)).toBeCloseTo(value, 1)
    }
  })

  test('firmware version stops at the hardware name, ignoring the flag and name tail', () => {
    const name = [...new TextEncoder().encode('Thor301'), 0]
    const tail = [0, 61, 0, 53, 0, 7, 71, 52, 52, 48, 56, 57, 55, 0, 0, 0, 1, 1, 0, 1, 0, 0]
    const crc = [178, 184, 38, 141]
    expect(parseFwVersion(Uint8Array.from([0, 6, 5, ...name, ...tail, ...crc]))).toBe(
      'FW 6.05 · Thor301',
    )
    expect(parseFwVersion(Uint8Array.of(0, 7, 0))).toBe('FW 7.00')
    expect(parseFwVersion(Uint8Array.of(0, 6))).toBeNull()
  })
})

describe('link', () => {
  let board: VirtualBoard
  let app: FakeApp

  beforeEach(async () => {
    board = await poweredBoard()
    app = new FakeApp()
    board.attach(app)
  })

  test('refuses the configured number of connects, then links', async () => {
    board.faults.refuseConnects = 1
    board.handleText({ type: 'connect' })
    await settle(850)
    expect(app.messages).toEqual([
      { type: 'lost', status: GATT_ERROR_STATUS, message: 'connect refused' },
    ])
    board.handleText({ type: 'connect' })
    await settle()
    expect(app.messages.at(-1)).toEqual({ type: 'ready' })
  })

  test('a board out of range is only found once it comes back', async () => {
    board.setInRange(false)
    board.handleText({ type: 'scan' })
    await settle(350)
    expect(app.messages).toEqual([])
    board.setInRange(true)
    await settle(350)
    expect(app.messages.map((message) => message.type)).toEqual(['found'])
  })

  test('answers telemetry polls over CAN with live ride data', async () => {
    board.handleText({ type: 'connect' })
    await settle()
    board.handleBinary(request([COMM_CUSTOM_APP_DATA, REFLOAT_MAGIC, REFLOAT_GET_ALLDATA, 2]))
    expect(app.replies).toHaveLength(1)
    expect([...app.replies[0].subarray(0, 3)]).toEqual([
      COMM_CUSTOM_APP_DATA,
      REFLOAT_MAGIC,
      REFLOAT_GET_ALLDATA,
    ])
    expect(app.replies[0].length).toBe(42)
  })

  test('answers MCCONF with the Thor301 blob when the fixture recorded none', async () => {
    board.handleText({ type: 'connect' })
    await settle()
    board.handleBinary(request([COMM_GET_MCCONF]))
    expect(app.replies).toHaveLength(1)
    expect(app.replies[0].length).toBe(1 + 477)
    expect([...app.replies[0].subarray(0, 5)]).toEqual([COMM_GET_MCCONF, 0x3f, 0x82, 0x9c, 0xf7])
  })
})

describe('topology', () => {
  async function linked(topology: Topology) {
    const board = await poweredBoard(topology)
    const app = new FakeApp()
    board.attach(app)
    board.handleText({ type: 'connect' })
    await settle()
    const send = (...payload: number[]) => {
      app.replies.length = 0
      board.handleBinary(encodeFrame(Uint8Array.from(payload)))
      return app.replies.map((reply) => [...reply])
    }
    return { board, send }
  }

  test('parses direct and can-bridge with an optional CAN id', () => {
    expect(parseTopology('direct')).toEqual({ kind: 'direct' })
    expect(parseTopology('can-bridge')).toEqual({ kind: 'can-bridge', canId: 98 })
    expect(parseTopology('can-bridge:12')).toEqual({ kind: 'can-bridge', canId: 12 })
    expect(() => parseTopology('can-bridge:300')).toThrow('CAN id')
    expect(() => parseTopology('direct:4')).toThrow('topology')
    expect(() => parseTopology('can-bridge:12:3')).toThrow('topology')
  })

  test('a direct board answers plain frames and has no CAN bus to forward to', async () => {
    const { board, send } = await linked({ kind: 'direct' })
    expect(send(COMM_FW_VERSION)[0]?.[0]).toBe(COMM_FW_VERSION)
    expect(send(COMM_PING_CAN)).toEqual([[COMM_PING_CAN]])
    expect(send(COMM_FORWARD_CAN, 98, COMM_FW_VERSION)).toEqual([])
    expect(board.status().traffic.at(-1)?.note).toBe('no CAN bus on a direct board (CAN 98)')
  })

  test('a CAN bridge answers only frames forwarded to its controller id', async () => {
    const { board, send } = await linked({ kind: 'can-bridge', canId: 7 })
    expect(send(COMM_PING_CAN)).toEqual([[COMM_PING_CAN, 7]])
    expect(send(COMM_FORWARD_CAN, 7, COMM_FW_VERSION)[0]?.[0]).toBe(COMM_FW_VERSION)
    expect(send(COMM_FORWARD_CAN, 98, COMM_FW_VERSION)).toEqual([])
    expect(board.status().traffic.at(-1)?.note).toBe('no CAN device 98')
    expect(send(COMM_CUSTOM_APP_DATA, REFLOAT_MAGIC, REFLOAT_GET_ALLDATA, 2)).toEqual([])
    expect(board.status().traffic.at(-1)?.note).toBe('bridge ignores unforwarded ALLDATA')
  })
})

describe('power', () => {
  test('powering off drops the link and hides the board until it powers back on', async () => {
    const board = await poweredBoard()
    const app = new FakeApp()
    const visibility: boolean[] = []
    board.onVisibility((visible) => visibility.push(visible))
    board.attach(app)
    board.handleText({ type: 'connect' })
    await settle()
    await board.setPowered(false)
    expect(app.messages.at(-1)).toEqual({
      type: 'lost',
      status: LINK_LOST_STATUS,
      message: 'board powered off',
    })
    board.handleText({ type: 'scan' })
    await settle(350)
    expect(app.messages.filter((message) => message.type === 'found')).toEqual([])
    await board.setPowered(true)
    await settle(350)
    expect(app.messages.at(-1)?.type).toBe('found')
    expect(visibility).toEqual([false, true])
  })

  test('COMM_SHUTDOWN powers off stationary board and ignores moving board', async () => {
    const board = await poweredBoard()
    const app = new FakeApp()
    board.attach(app)
    board.handleText({ type: 'connect' })
    await settle()

    Object.assign(board.ride.input, { leftPad: true, rightPad: true, throttle: 1 })
    rideFor(2, board.ride)
    board.handleBinary(request([COMM_SHUTDOWN, 0, 0]))
    await settle()
    expect(board.powered).toBe(true)

    Object.assign(board.ride.input, { leftPad: false, rightPad: false, throttle: 0 })
    rideFor(5, board.ride)
    board.handleBinary(request([COMM_SHUTDOWN, 0, 0]))
    await settle()
    expect(board.powered).toBe(false)
    expect(app.messages.at(-1)).toEqual({
      type: 'lost',
      status: LINK_LOST_STATUS,
      message: 'board powered off',
    })
  })
})

describe('config writes', () => {
  const original = profile.config.get(0)!
  const written = Uint8Array.from(
    original.map((byte, index) => (index === original.length - 1 ? byte ^ 1 : byte)),
  )

  async function write(mode: Parameters<typeof applyControl>[0] & { type: 'faults' }) {
    const board = await poweredBoard()
    const app = new FakeApp()
    board.attach(app)
    board.handleText({ type: 'connect' })
    await settle()
    applyControl(mode, board)
    board.handleBinary(request([COMM_SET_CUSTOM_CONFIG, 0, ...written]))
    const acked = app.replies.some((reply) => reply[0] === COMM_SET_CUSTOM_CONFIG)
    applyControl({ type: 'faults', faults: { configWrite: 'ack' } }, board)
    if (mode.faults.configWrite === 'drop-link') {
      board.handleText({ type: 'connect' })
      await settle()
    }
    board.handleBinary(request([COMM_GET_CUSTOM_CONFIG, 0]))
    const readBack = app.replies.findLast((reply) => reply[0] === COMM_GET_CUSTOM_CONFIG)!.slice(2)
    return { acked, applied: Bun.deepEquals(readBack, written), messages: app.messages }
  }

  test.each([
    ['ack', true, true],
    ['timeout', false, false],
    ['ack-not-applied', true, false],
    ['applied-ack-lost', false, true],
  ] as const)('%s → acked %p, applied %p', async (configWrite, acked, applied) => {
    const result = await write({ type: 'faults', faults: { configWrite } })
    expect({ acked: result.acked, applied: result.applied }).toEqual({ acked, applied })
  })

  test('drop-link loses the link without applying the write', async () => {
    const result = await write({ type: 'faults', faults: { configWrite: 'drop-link' } })
    expect(result.acked).toBe(false)
    expect(result.applied).toBe(false)
    expect(result.messages).toContainEqual({
      type: 'lost',
      status: LINK_LOST_STATUS,
      message: 'link dropped during config write',
    })
  })
})

describe('ride model', () => {
  test('mounting engages, hard riding heats the controller, dismounting at speed faults the switch', () => {
    const ride = new RideModel(profile)
    expect(ride.snapshot().state).toBe(RUN_STATE.faultStartup)
    Object.assign(ride.input, { leftPad: true, rightPad: true, throttle: 1 })
    rideFor(3, ride)
    const riding = ride.snapshot()
    expect<number[]>([RUN_STATE.running, RUN_STATE.tiltback]).toContain(riding.state)
    expect(riding.speedKmh).toBeGreaterThan(20)

    ride.settings.heatMultiplier = 25
    Object.assign(ride.input, { throttle: 0.6 })
    ride.settings.slopePct = 15
    rideFor(20, ride)
    expect(ride.snapshot().mosfetTempC).toBeGreaterThan(riding.mosfetTempC + 10)

    Object.assign(ride.input, { leftPad: false, rightPad: false })
    rideFor(0.1, ride)
    expect(ride.snapshot().state).toBe(RUN_STATE.faultSwitchHalf)
  })

  test('the reset scenario returns a hot, moving board to a cool standstill', () => {
    const board = fixtureBoard()
    const ride = board.ride
    ride.settings.heatMultiplier = 25
    Object.assign(ride.input, { leftPad: true, rightPad: true, throttle: 1 })
    rideFor(10, ride)
    applyControl({ type: 'scenario', name: 'reset' }, board)
    const reset = ride.snapshot()
    expect(reset.state).toBe(RUN_STATE.faultStartup)
    expect(reset.speedKmh).toBe(0)
    expect(reset.mosfetTempC).toBe(ride.settings.ambientC)
    expect(reset.motorTempC).toBe(ride.settings.ambientC)
    expect(ride.settings.heatMultiplier).toBe(1)
    expect(ride.mounted).toBe(false)
  })

  test('ten minutes of hard stop-and-go riding stays below alert temperatures', () => {
    const ride = new RideModel(profile)
    Object.assign(ride.input, { leftPad: true, rightPad: true })
    for (let second = 0; second < 600; second++) {
      const phase = second % 12
      ride.input.throttle = phase < 7 ? 1 : phase < 10 ? -1 : 0
      rideFor(1, ride)
    }
    expect(ride.snapshot().mosfetTempC).toBeLessThan(60)
    expect(ride.snapshot().motorTempC).toBeLessThan(75)
  })

  test('the BMS reports charger voltage only while a charger is plugged in', () => {
    const ride = new RideModel(profile)
    const chargePortV = () => new DataView(ride.bms().buffer).getInt32(5) / 1e6
    expect(chargePortV()).toBe(0)
    ride.settings.chargerA = 4
    expect(chargePortV()).toBeGreaterThan(ride.settings.cells * 4.2)
  })

  test('charging raises SoC and voltage with current flowing into the pack', () => {
    const ride = new RideModel(profile)
    ride.setSoc(0.5)
    const before = ride.snapshot()
    ride.settings.chargerA = 4
    rideFor(60, ride)
    const after = ride.snapshot()
    expect(after.soc).toBeGreaterThan(before.soc)
    expect(after.batteryVoltageV).toBeGreaterThan(before.batteryVoltageV)
    expect(after.batteryCurrentA).toBeLessThan(0)
  })

  test('bumps rock pitch and roll while riding but not at a standstill', () => {
    const ride = new RideModel(profile, seededRandom(7))
    ride.overrides.bumpsDeg = 6
    const spread = (seconds: number) => {
      const pitches: number[] = []
      const rolls: number[] = []
      for (let i = 0; i < seconds * 50; i++) {
        ride.step(20)
        pitches.push(ride.snapshot().pitchDeg)
        rolls.push(ride.snapshot().rollDeg)
      }
      const range = (values: number[]) => Math.max(...values) - Math.min(...values)
      return { pitch: range(pitches), roll: range(rolls) }
    }
    expect(spread(2)).toEqual({ pitch: 0, roll: 0 })
    Object.assign(ride.input, { leftPad: true, rightPad: true, throttle: 0.3 })
    rideFor(3, ride)
    const riding = spread(3)
    expect(riding.pitch).toBeGreaterThan(5)
    expect(riding.roll).toBeGreaterThan(5)
  })

  test('a weak cell sags further under load', () => {
    const ride = new RideModel(profile)
    Object.assign(ride.overrides, { weakCell: 3, weakCellSagMv: 150 })
    const idleGap =
      Math.min(...ride.snapshot().cellVoltages.filter((_, i) => i !== 3)) -
      ride.snapshot().cellVoltages[3]
    Object.assign(ride.input, { leftPad: true, rightPad: true, throttle: 1 })
    rideFor(2, ride)
    const cells = ride.snapshot().cellVoltages
    const loadGap = Math.min(...cells.filter((_, i) => i !== 3)) - cells[3]
    expect(loadGap).toBeGreaterThan(idleGap)
  })
})

describe('shell commands', () => {
  function shell() {
    const board = fixtureBoard()
    const ride = board.ride
    const state = () =>
      ({ input: ride.input, ride: ride.snapshot(), scenarios: SCENARIOS }) as VirtualBoardState
    const run = (line: string) =>
      runBoardLine(line, BOARD_COMMANDS, {
        state,
        send: (control) => applyControl(control, board),
      })
    return { ride, board, run }
  }

  test('ride mounts and cruises to the target until the page throttle takes over', () => {
    const { ride, board, run } = shell()
    expect(run('ride 20').every((result) => result.ok)).toBe(true)
    rideFor(8, ride)
    expect(ride.snapshot().speedKmh).toBeGreaterThan(18)
    expect(ride.snapshot().speedKmh).toBeLessThan(22)

    applyControl({ type: 'input', input: { throttle: -1 } }, board)
    expect(ride.snapshot().cruiseKmh).toBeNull()
  })

  test('stepping off cancels the cruise', () => {
    const { ride, run } = shell()
    run('ride 20')
    rideFor(2, ride)
    run('dismount')
    rideFor(0.1, ride)
    expect(ride.snapshot().cruiseKmh).toBeNull()
  })

  test('each command in a line sees what the commands before it changed', () => {
    const { ride, run } = shell()
    expect(run('cells 24; cell 22 180mv').map((result) => result.ok)).toEqual([true, true])
    expect(ride.overrides.weakCell).toBe(21)
  })

  test('a line runs bare scenario names and reports each failing command', () => {
    const { board, run } = shell()
    const results = run('flaky-link; bogus; cell 99')
    expect(results.map((result) => result.ok)).toEqual([true, false, false])
    expect(results[2].message).toBe('cell: pick 1–20')
    expect(board.faults.dropPercent).toBe(10)
  })
})
