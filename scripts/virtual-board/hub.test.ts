import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'

import type { AppPort, ServerMessage } from './board.ts'
import { GATT_ERROR_STATUS, LINK_LOST_STATUS } from './board.ts'
import { applyControl } from './control.ts'
import type { EmulatedPair, FirmwareHandle } from './emulated.ts'
import { MAX_PENDING_REQUESTS } from './emulated.ts'
import type { FirmwareInputs } from './firmware/inputs.ts'
import type { FirmwareExit, FirmwareResponse } from './firmware/worker.ts'
import type { HubMessage } from './hub.ts'
import { VirtualHub, slugify } from './hub.ts'
import {
  COMM_CUSTOM_APP_DATA,
  COMM_FW_VERSION,
  COMM_SET_CUSTOM_CONFIG,
  FrameReassembler,
  REFLOAT_GET_INFO,
  REFLOAT_MAGIC,
  encodeFrame,
  parseFwVersion,
} from './protocol.ts'
import { RUN_STATE } from './ride.ts'
import { startServer, type VirtualHubServer } from './server.ts'

const RECORDING = 'replay-thor301'

class FakeFirmware implements FirmwareHandle {
  alive = true
  stalled = false
  readonly inputs: FirmwareInputs = {}
  readonly exited: Promise<FirmwareExit>
  private finish!: (exit: FirmwareExit) => void

  constructor(private readonly pair: EmulatedPair) {
    this.exited = new Promise((resolve) => (this.finish = resolve))
  }

  async set(inputs: FirmwareInputs): Promise<void> {
    Object.assign(this.inputs, inputs)
  }

  async step(): Promise<Uint8Array[]> {
    return []
  }

  async request(payload: Uint8Array): Promise<FirmwareResponse> {
    if (!this.alive) throw new Error('dead')
    if (this.stalled) return new Promise(() => {})
    const [major, minor] = this.pair.vesc.split('.').map(Number)
    const refloat = this.pair.refloat.replace('refloat-', '').split('.').map(Number)
    switch (payload[0]) {
      case COMM_FW_VERSION:
        return {
          replies: [Uint8Array.of(COMM_FW_VERSION, major, minor, 54, 48, 0)],
          configWrite: null,
        }
      case COMM_SET_CUSTOM_CONFIG:
        return { replies: [Uint8Array.of(COMM_SET_CUSTOM_CONFIG)], configWrite: 'rejected' }
      case COMM_CUSTOM_APP_DATA: {
        const name = new Uint8Array(20)
        name.set(new TextEncoder().encode('refloat'))
        const info = [COMM_CUSTOM_APP_DATA, REFLOAT_MAGIC, REFLOAT_GET_INFO, 2, 0]
        return { replies: [Uint8Array.from([...info, ...name, ...refloat])], configWrite: null }
      }
    }
    return { replies: [], configWrite: null }
  }

  async stop(): Promise<FirmwareExit> {
    return this.die({ exitCode: 0, signal: null, reason: 'requested' })
  }

  crash(): void {
    void this.die({ exitCode: null, signal: 'SIGABRT', reason: 'crashed' })
  }

  private die(exit: FirmwareExit): Promise<FirmwareExit> {
    this.alive = false
    this.finish(exit)
    return this.exited
  }
}

function fakeFirmware() {
  const launched: FakeFirmware[] = []
  const control: { gate: Promise<void> | null; fail: string | null } = { gate: null, fail: null }
  const launcher = (pair: EmulatedPair) => async () => {
    if (control.gate) await control.gate
    if (control.fail) throw new Error(control.fail)
    const firmware = new FakeFirmware(pair)
    launched.push(firmware)
    return firmware
  }
  return { launched, launcher, control }
}

class FakeApp implements AppPort {
  readonly messages: ServerMessage[] = []
  readonly replies: Uint8Array[] = []
  private readonly rx = new FrameReassembler()

  text(message: ServerMessage): void {
    this.messages.push(message)
  }

  binary(bytes: Uint8Array): void {
    this.replies.push(...this.rx.feed(bytes))
  }
}

const settle = (ms = 5) => Bun.sleep(ms)

describe('VirtualHub', () => {
  test('hosts boards with unique vb: ids and announces power and removal', async () => {
    const { launcher } = fakeFirmware()
    const hub = new VirtualHub({ recording: RECORDING, launcher })
    const events: HubMessage[] = []
    hub.subscribe((message) => events.push(message))
    const a = await hub.create({ name: 'Thor', vesc: '6.02', refloat: '1.2.3' })
    const b = await hub.create({ name: 'Thor', vesc: '6.05', refloat: 'refloat-1.3.1' })
    const c = await hub.create({ recording: RECORDING, powered: false })
    expect([a.id, b.id, c.id]).toEqual(['vb:thor', 'vb:thor-2', 'vb:virtual-thor301'])
    expect(hub.describe(b)).toMatchObject({
      backend: 'emulated',
      firmware: 'FW 6.05 · 60',
      refloatVersion: 'Refloat 1.3.1',
      topology: 'direct',
    })
    expect(hub.describe(c)).toMatchObject({ backend: 'fixture', powered: false })
    expect(hub.get('thor-2')).toBe(b)
    expect(hub.get(undefined)).toBe(a)

    events.length = 0
    await hub.power(a, false)
    await hub.power(c, true)
    expect(await hub.remove('vb:thor-2')).toBe(true)
    expect(events.filter((event) => event.type !== 'boards')).toEqual([
      { type: 'withdraw', id: 'vb:thor', reason: 'power-off' },
      { type: 'advertise', board: hub.describe(c) },
      { type: 'withdraw', id: 'vb:thor-2', reason: 'removed' },
    ])
    expect(events.at(-1)).toEqual({
      type: 'boards',
      boards: [hub.describe(a), hub.describe(c)],
    })
    await hub.close()
  })

  test('rejects mixed or unknown specs before starting anything', async () => {
    const { launched, launcher } = fakeFirmware()
    const hub = new VirtualHub({ recording: RECORDING, launcher })
    await expect(hub.create({ vesc: '6.05', recording: RECORDING })).rejects.toThrow('not both')
    await expect(hub.create({ vesc: '9.99' })).rejects.toThrow('Unknown firmware 9.99')
    await expect(hub.create({ vesc: '6.05', topology: 'mesh' })).rejects.toThrow('topology')
    expect(launched).toEqual([])
    expect(slugify('VESC 6.05 × Refloat 1.3.1')).toBe('vesc-6-05-refloat-1-3-1')
  })
})

describe('EmulatedBackend', () => {
  test('feeds signed and absolute distance from the ride into the firmware', async () => {
    const { launched, launcher } = fakeFirmware()
    const hub = new VirtualHub({ recording: RECORDING, launcher })
    const board = await hub.create({ vesc: '6.05' })
    const { ride } = board
    Object.assign(ride.input, { leftPad: true, rightPad: true })
    for (let i = 0; i < 10 && ride.snapshot().state !== RUN_STATE.running; i++) board.tick(20)
    ride.input.throttle = -1
    for (let i = 0; i < 100; i++) board.tick(20)
    await settle()
    board.tick(20)
    await settle()
    const { distanceM, distanceAbsM, speedMs } = launched[0].inputs
    expect(speedMs).toBeLessThan(0)
    expect(distanceM).toBeLessThan(-0.5)
    expect(distanceAbsM).toBeCloseTo(-distanceM!, 6)
    await hub.close()
  })

  test('surfaces firmware config write verdicts in traffic and status', async () => {
    const { launcher } = fakeFirmware()
    const hub = new VirtualHub({ recording: RECORDING, launcher })
    const board = await hub.create({ vesc: '6.05' })
    const app = new FakeApp()
    board.attach(app)
    board.handleText({ type: 'connect' })
    await settle()
    board.handleBinary(encodeFrame(Uint8Array.of(COMM_SET_CUSTOM_CONFIG, 0, 1, 2, 3, 4, 5)))
    await settle()
    expect(app.replies.map((reply) => [...reply])).toEqual([[COMM_SET_CUSTOM_CONFIG]])
    expect(board.status().traffic.map((entry) => entry.note)).toContain(
      'firmware config write rejected',
    )
    expect(board.status().backend).toMatchObject({ lastConfigWrite: 'rejected' })
    await hub.close()
  })

  test('a crash drops only that board, and a power cycle restarts its firmware', async () => {
    const { launched, launcher } = fakeFirmware()
    const hub = new VirtualHub({ recording: RECORDING, launcher })
    const doomed = await hub.create({ vesc: '6.02', refloat: '1.2.3' })
    const survivor = await hub.create({ vesc: '6.05' })
    const apps = [new FakeApp(), new FakeApp()]
    for (const [index, board] of [doomed, survivor].entries()) {
      board.attach(apps[index])
      board.handleText({ type: 'connect' })
    }
    await settle()
    launched[0].crash()
    await settle()
    expect(apps[0].messages.at(-1)).toEqual({
      type: 'lost',
      status: LINK_LOST_STATUS,
      message: 'firmware crashed (SIGABRT)',
    })
    expect(doomed.status().backend).toMatchObject({ state: 'crashed' })
    survivor.handleBinary(encodeFrame(Uint8Array.of(COMM_FW_VERSION)))
    await settle()
    expect(parseFwVersion(apps[1].replies[0])).toBe('FW 6.05 · 60')

    await hub.power(doomed, false)
    await hub.power(doomed, true)
    expect(launched).toHaveLength(3)
    expect(doomed.status().backend).toMatchObject({ state: 'running', error: null })
    await hub.close()
  })
})

describe('board lifecycle', () => {
  test('a board whose firmware fails to start is never registered or advertised', async () => {
    const { launcher, control } = fakeFirmware()
    const hub = new VirtualHub({ recording: RECORDING, launcher })
    const events: HubMessage[] = []
    hub.subscribe((message) => events.push(message))
    control.fail = 'clang exploded'
    await expect(hub.create({ vesc: '6.05' })).rejects.toThrow('clang exploded')
    expect(hub.list()).toEqual([])
    expect(events).toEqual([])
    await hub.close()
  })

  test('a failed power on leaves the board off and unadvertised', async () => {
    const { launched, launcher, control } = fakeFirmware()
    const hub = new VirtualHub({ recording: RECORDING, launcher })
    const board = await hub.create({ vesc: '6.05' })
    await hub.power(board, false)
    expect(launched[0].alive).toBe(false)
    control.fail = 'no slot'
    await expect(hub.power(board, true)).rejects.toThrow('no slot')
    expect(board.powered).toBe(false)
    expect(board.visible).toBe(false)
    expect(hub.snapshot().map((message) => message.type)).toEqual(['boards', 'batteries'])
    await hub.close()
  })

  test('a crashed board withdraws as crashed and refuses the handshake', async () => {
    const { launched, launcher } = fakeFirmware()
    const hub = new VirtualHub({ recording: RECORDING, launcher })
    const board = await hub.create({ vesc: '6.05' })
    const events: HubMessage[] = []
    hub.subscribe((message) => events.push(message))
    board.faults.handshakeDelayMs = 20
    const app = new FakeApp()
    board.attach(app)
    board.handleText({ type: 'connect' })
    launched[0].crash()
    await settle(40)
    expect(events).toEqual([{ type: 'withdraw', id: board.id, reason: 'crashed' }])
    expect(app.messages).toEqual([
      { type: 'lost', status: GATT_ERROR_STATUS, message: 'firmware crashed (SIGABRT)' },
    ])
    await hub.close()
  })

  test('shutting down while firmware starts stops the late worker', async () => {
    const { launched, launcher, control } = fakeFirmware()
    const hub = new VirtualHub({ recording: RECORDING, launcher })
    let open!: () => void
    control.gate = new Promise((resolve) => (open = resolve))
    const creating = hub.create({ vesc: '6.05' })
    await settle()
    const closing = hub.close()
    open()
    await expect(creating).rejects.toThrow()
    await closing
    expect(launched.every((firmware) => !firmware.alive)).toBe(true)
    expect(hub.list()).toEqual([])
  })

  test('removing a board while it powers on stops the late worker', async () => {
    const { launched, launcher, control } = fakeFirmware()
    const hub = new VirtualHub({ recording: RECORDING, launcher })
    const board = await hub.create({ vesc: '6.05', powered: false })
    let open!: () => void
    control.gate = new Promise((resolve) => (open = resolve))
    const powering = hub.power(board, true)
    await settle()
    await hub.remove(board.id)
    open()
    await expect(powering).rejects.toThrow('cancelled')
    expect(launched.every((firmware) => !firmware.alive)).toBe(true)
    await hub.close()
  })

  test('a stalled worker drops frames past the pending limit instead of queueing forever', async () => {
    const { launched, launcher } = fakeFirmware()
    const hub = new VirtualHub({ recording: RECORDING, launcher })
    const board = await hub.create({ vesc: '6.05' })
    const app = new FakeApp()
    board.attach(app)
    board.handleText({ type: 'connect' })
    await settle()
    launched[0].stalled = true
    for (let i = 0; i <= MAX_PENDING_REQUESTS; i++)
      board.handleBinary(encodeFrame(Uint8Array.of(COMM_FW_VERSION)))
    await settle()
    expect(board.status().traffic.at(-1)?.note).toStartWith('firmware busy')
    await hub.close()
  })

  test('scenarios announce range changes on the hub', async () => {
    const hub = new VirtualHub({ recording: RECORDING })
    const board = await hub.create({})
    const events: HubMessage[] = []
    hub.subscribe((message) => events.push(message))
    applyControl({ type: 'scenario', name: 'out-of-range' }, board)
    applyControl({ type: 'scenario', name: 'reset' }, board)
    expect(events).toEqual([
      { type: 'withdraw', id: board.id, reason: 'out-of-range' },
      { type: 'advertise', board: hub.describe(board) },
    ])
    await hub.close()
  })

  test('replay is refused on an emulated board', async () => {
    const { launcher } = fakeFirmware()
    const hub = new VirtualHub({ recording: RECORDING, launcher })
    const board = await hub.create({ vesc: '6.05' })
    expect(() => applyControl({ type: 'mode', mode: 'replay' }, board)).toThrow('emulated')
    expect(board.ride.mode).toBe('live')
    await hub.close()
  })
})

describe('hub server', () => {
  let running: VirtualHubServer
  let base: string

  beforeAll(async () => {
    const { launcher } = fakeFirmware()
    running = await startServer({
      port: 0,
      lan: false,
      recording: RECORDING,
      seed: 1,
      initial: { recording: RECORDING },
      launcher,
      log: () => {},
    })
    base = `127.0.0.1:${running.server.port}`
  })

  afterAll(() => running.stop())

  afterEach(async () => {
    for (const board of running.hub.list().slice(1)) await running.hub.remove(board.id)
  })

  function listen(path: string) {
    const ws = new WebSocket(`ws://${base}${path}`)
    ws.binaryType = 'arraybuffer'
    const texts: unknown[] = []
    const frames = new FrameReassembler()
    const replies: Uint8Array[] = []
    ws.onmessage = (event) => {
      if (typeof event.data === 'string') texts.push(JSON.parse(event.data))
      else replies.push(...frames.feed(new Uint8Array(event.data as ArrayBuffer)))
    }
    const opened = new Promise((resolve) => (ws.onopen = resolve))
    const until = async (done: () => boolean) => {
      for (let i = 0; i < 200 && !done(); i++) await settle(10)
      expect(done()).toBe(true)
    }
    return { ws, texts, replies, opened, until }
  }

  const api = (path: string, method = 'GET', body?: unknown) =>
    fetch(`http://${base}${path}`, {
      method,
      body: body == null ? undefined : JSON.stringify(body),
    })

  test('/hub streams the board list, advertise and withdraw events', async () => {
    const hub = listen('/hub')
    await hub.until(() => hub.texts.length >= 2)
    expect(hub.texts.slice(0, 2)).toMatchObject([
      { type: 'boards', boards: [{ id: 'vb:virtual-thor301', powered: true }] },
      { type: 'advertise', board: { id: 'vb:virtual-thor301', rssi: -60 } },
    ])
    hub.texts.length = 0
    const created = await api('/api/boards', 'POST', { name: 'Emu', vesc: '6.05' })
    expect(created.status).toBe(201)
    expect(await api('/api/boards/vb:emu/power', 'POST', { on: false })).toHaveProperty(
      'status',
      200,
    )
    expect((await api('/api/boards/emu', 'DELETE')).status).toBe(204)
    await hub.until(() => hub.texts.length >= 6)
    expect(hub.texts.filter((text) => (text as HubMessage).type !== 'boards')).toMatchObject([
      { type: 'advertise', board: { id: 'vb:emu', backend: 'emulated', firmware: 'FW 6.05 · 60' } },
      { type: 'withdraw', id: 'vb:emu', reason: 'power-off' },
      { type: 'withdraw', id: 'vb:emu', reason: 'removed' },
    ])
    hub.ws.close()
  })

  test('/board?id= carries one board’s wire traffic; plain /board is the first board', async () => {
    await api('/api/boards', 'POST', { name: 'Emu', vesc: '6.02', refloat: '1.2.3' })
    expect((await fetch(`http://${base}/board?id=vb:nope`)).status).toBe(404)
    const emu = listen('/board?id=vb:emu')
    const legacy = listen('/board')
    await Promise.all([emu.opened, legacy.opened])
    for (const app of [emu, legacy]) {
      app.ws.send(JSON.stringify({ type: 'hello', platform: 'test' }))
      app.ws.send(JSON.stringify({ type: 'connect' }))
    }
    await emu.until(() => emu.texts.some((text) => (text as ServerMessage).type === 'ready'))
    await legacy.until(() => legacy.texts.some((text) => (text as ServerMessage).type === 'ready'))
    emu.ws.send(encodeFrame(Uint8Array.of(COMM_FW_VERSION)))
    legacy.ws.send(encodeFrame(Uint8Array.of(34, 98, COMM_FW_VERSION)))
    await emu.until(() => emu.replies.length > 0)
    await legacy.until(() => legacy.replies.length > 0)
    expect(parseFwVersion(emu.replies[0])).toBe('FW 6.02 · 60')
    expect(parseFwVersion(legacy.replies[0])).toBe('FW 6.05 · Thor301')

    const state = (await (await api('/api/boards/vb:emu/state')).json()) as {
      board: { attached: boolean; platform: string; link: string }
      hardware: { deviceId: string; refloatVersion: string; transport: string }
    }
    expect(state.board).toMatchObject({ attached: true, platform: 'test', link: 'linked' })
    expect(state.hardware).toMatchObject({
      deviceId: 'vb:emu',
      refloatVersion: 'Refloat 1.2.3',
      transport: 'direct',
    })

    await api('/api/boards/vb:emu/power', 'POST', { on: false })
    await emu.until(() =>
      emu.texts.some((text) => (text as ServerMessage & { status?: number }).status === 8),
    )
    expect(running.hub.get(undefined)!.status().link).toBe('linked')
    const closed = new Promise<CloseEvent>((resolve) => (emu.ws.onclose = resolve))
    await api('/api/boards/vb:emu', 'DELETE')
    expect((await closed).code).toBe(4404)
    legacy.ws.close()
  })

  test('commands, state and traffic stay per board', async () => {
    await api('/api/boards', 'POST', { name: 'Emu', vesc: '6.05' })
    const run = await api('/api/boards/vb:emu/command', 'POST', { line: 'mount; range off' })
    expect(((await run.json()) as { results: { ok: boolean }[] }).results).toMatchObject([
      { ok: true },
      { ok: true },
    ])
    expect(running.hub.get('emu')!.ride.input.leftPad).toBe(true)
    expect(running.hub.get(undefined)!.ride.input.leftPad).toBe(false)
    const traffic = (await (await api('/api/boards/emu/traffic?sinceMs=0')).json()) as unknown[]
    expect(Array.isArray(traffic)).toBe(true)
    expect((await api('/api/boards/vb:nope/state')).status).toBe(404)
  })

  test('a second app replaces the first, whose frames are then ignored', async () => {
    const first = listen('/board')
    await first.opened
    const closed = new Promise<CloseEvent>((resolve) => (first.ws.onclose = resolve))
    const second = listen('/board?id=vb:virtual-thor301&token=ignored')
    await second.opened
    expect((await closed).code).toBe(4409)
    second.ws.send(JSON.stringify({ type: 'hello', platform: 'second' }))
    await second.until(() => running.hub.get(undefined)!.status().platform === 'second')
    second.ws.close()
  })

  test('lists and accepts only recordings that can answer a Board Probe', async () => {
    const catalog = await api('/api/firmware')
    const { recordings } = (await catalog.json()) as { recordings: string[] }
    expect(recordings).toContain(RECORDING)
    expect(recordings).not.toContain('replay-synthetic-bms')

    const bms = await api('/api/boards', 'POST', { recording: 'replay-synthetic-bms' })
    expect(bms.status).toBe(400)
    expect(((await bms.json()) as { error: string }).error).toContain('Refloat INFO replies')

    const escape = await api('/api/boards', 'POST', { recording: '../../package' })
    expect(escape.status).toBe(400)
    expect(((await escape.json()) as { error: string }).error).toContain('Recording not found')
  })

  test('rejects replay on emulated boards', async () => {
    await api('/api/boards', 'POST', { name: 'Emu', vesc: '6.05' })
    const run = await api('/api/boards/vb:emu/command', 'POST', { line: 'replay' })
    expect(((await run.json()) as { results: { ok: boolean }[] }).results).toMatchObject([
      { ok: false },
    ])
  })
})

describe.skipIf(
  !(
    (process.platform === 'darwin' || process.platform === 'linux') &&
    process.env.VIRTUAL_FW === '1'
  ),
)('real firmware boards', () => {
  test('one hub hosts 6.02 × 1.2.3, 6.05 × 1.3.1 and 8.00 × 1.3.2-beta1 side by side', async () => {
    const hub = new VirtualHub({ recording: RECORDING })
    try {
      const old = await hub.create({ vesc: '6.02', refloat: '1.2.3' })
      const current = await hub.create({ vesc: '6.05', refloat: '1.3.1' })
      const next = await hub.create({ vesc: '8.00', refloat: '1.3.2-beta1' })
      expect(hub.describe(old)).toMatchObject({
        firmware: 'FW 6.02 · 60',
        refloatVersion: 'Refloat 1.2.3-3',
      })
      expect(hub.describe(current)).toMatchObject({
        firmware: 'FW 6.05 · 60',
        refloatVersion: 'Refloat 1.3.1-1',
      })
      expect(hub.describe(next)).toMatchObject({
        firmware: 'FW 8.00 · 60',
        refloatVersion: 'Refloat 1.3.2-beta1',
      })
      for (const [board, firmware] of [
        [old, 'FW 6.02 · 60'],
        [current, 'FW 6.05 · 60'],
        [next, 'FW 8.00 · 60'],
      ] as const) {
        const app = new FakeApp()
        board.attach(app)
        board.handleText({ type: 'connect' })
        for (let i = 0; i < 100 && board.status().link !== 'linked'; i++) await settle(10)
        board.handleBinary(encodeFrame(Uint8Array.of(COMM_FW_VERSION)))
        for (let i = 0; i < 100 && app.replies.length === 0; i++) await settle(10)
        expect(parseFwVersion(app.replies[0])).toBe(firmware)
      }
    } finally {
      await hub.close()
    }
  }, 600_000)
})
