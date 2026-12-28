import { afterEach, describe, expect, test } from 'bun:test'

import { seededRandom } from './board.ts'
import { runLine } from './commands.ts'
import { VirtualHub } from './hub.ts'
import { startServer, type VirtualHubServer } from './server.ts'
import { VirtualWorld, WORLD_COMMANDS, type WorldMessage, type WorldSnapshot } from './world.ts'

const RECORDING = 'replay-thor301'

function nextWsMessage(
  ws: WebSocket,
  predicate?: (msg: WorldMessage) => boolean,
): Promise<WorldMessage> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timed out waiting for /world message')), 3000)
    const onMessage = (event: MessageEvent) => {
      const parsed = JSON.parse(String(event.data)) as WorldMessage
      if (predicate && !predicate(parsed)) return
      clearTimeout(timer)
      ws.removeEventListener('message', onMessage)
      resolve(parsed)
    }
    ws.addEventListener('message', onMessage)
  })
}

describe('VirtualWorld', () => {
  test('emits live, weak, lost, and off GPS modes cleanly', () => {
    const world = new VirtualWorld(
      { latitude: 51.1, longitude: 17.0, headingDeg: 90 },
      seededRandom(42),
    )
    const events: WorldMessage[] = []
    world.subscribe((msg) => events.push(msg))

    expect(world.connectMessages()).toEqual([
      { type: 'world', gpsActive: true, headingDeg: 90 },
      {
        type: 'fix',
        fix: {
          t: 0,
          latitude: 51.1,
          longitude: 17.0,
          speedMps: 0,
          bearingDeg: 90,
          accuracyM: 4,
          altitudeM: 120,
        },
      },
    ])

    world.apply({ type: 'gps-mode', mode: 'weak', accuracyM: 42 })
    expect(events.at(-1)).toMatchObject({ type: 'fix', fix: { accuracyM: 42 } })

    events.length = 0
    world.apply({ type: 'gps-mode', mode: 'lost' })
    expect(world.gpsActive).toBe(true)
    world.tick(5000, null)
    expect(events.filter((e) => e.type === 'fix')).toEqual([])

    world.apply({ type: 'gps-mode', mode: 'off' })
    expect(world.gpsActive).toBe(false)
    expect(world.snapshot().headingDeg).toBeNull()
    expect(events).toContainEqual({ type: 'world', gpsActive: false, headingDeg: null })

    world.apply({ type: 'gps-mode', mode: 'live' })
    expect(world.gpsActive).toBe(true)
    expect(world.snapshot().headingDeg).toBe(90)
    expect(events).toContainEqual({ type: 'world', gpsActive: true, headingDeg: 90 })
  })

  test('supports deterministic jitter, jump, pos, compass modes, and reset', () => {
    const world = new VirtualWorld(
      { latitude: 51.1, longitude: 17.0, headingDeg: 0 },
      seededRandom(7),
    )
    const events: WorldMessage[] = []
    world.subscribe((msg) => events.push(msg))

    world.apply({ type: 'jump', meters: 111.32, bearingDeg: 0 })
    expect(world.snapshot().latitude).toBeCloseTo(51.101, 4)

    world.apply({ type: 'jitter', jitterM: 10 })
    events.length = 0
    world.tick(1000, null)
    const jittered = events.find((e) => e.type === 'fix')
    expect(jittered?.type).toBe('fix')
    if (jittered?.type === 'fix') {
      expect(jittered.fix.latitude).not.toBe(world.snapshot().latitude)
    }

    world.apply({ type: 'heading', mode: 'spin', spinDegPerSec: 90 })
    world.tick(500, null)
    expect(world.snapshot().headingDeg).toBeCloseTo(45, 0)

    world.apply({ type: 'heading', mode: 'off' })
    expect(world.snapshot().headingDeg).toBeNull()
    expect(events.at(-1)).toEqual({ type: 'heading', headingDeg: null })

    world.apply({ type: 'reset' })
    expect(world.snapshot()).toMatchObject({
      gpsMode: 'live',
      gpsActive: true,
      latitude: 51.1,
      longitude: 17.0,
      accuracyM: 4,
      jitterM: 0,
      headingMode: 'follow',
      headingDeg: 0,
    })
  })

  test('keeps stationary fixes at stop coordinates across power-off, power-on, reset, and board switches', async () => {
    const hub = new VirtualHub({ recording: RECORDING, seed: 1 })
    const boardA = await hub.create({ name: 'Board A', recording: RECORDING })
    const events: WorldMessage[] = []
    hub.subscribeWorld((msg) => events.push(msg))

    const startLat = hub.world.snapshot().latitude
    const startLon = hub.world.snapshot().longitude
    boardA.ride.input.leftPad = true
    boardA.ride.input.rightPad = true
    boardA.ride.setCruise(25)
    for (let i = 0; i < 250; i++) hub.tick(20)

    const moved = hub.world.snapshot()
    expect(Math.hypot(moved.latitude - startLat, moved.longitude - startLon)).toBeGreaterThan(
      0.0001,
    )

    await hub.power(boardA, false)
    events.length = 0
    for (let i = 0; i < 3000; i++) hub.tick(20)

    const fixAfterOff = events.find((e) => e.type === 'fix')
    expect(fixAfterOff?.type).toBe('fix')
    if (fixAfterOff?.type === 'fix') {
      expect(fixAfterOff.fix.latitude).toBeCloseTo(moved.latitude, 6)
      expect(fixAfterOff.fix.longitude).toBeCloseTo(moved.longitude, 6)
      expect(fixAfterOff.fix.speedMps).toBe(0)
    }

    await hub.power(boardA, true)
    hub.tick(20)
    const afterPowerOn = hub.world.snapshot()
    expect(
      Math.hypot(afterPowerOn.latitude - moved.latitude, afterPowerOn.longitude - moved.longitude),
    ).toBeLessThan(0.00005)

    boardA.ride.reset()
    boardA.ride.input.leftPad = true
    boardA.ride.input.rightPad = true
    boardA.ride.setCruise(15)
    hub.tick(20)
    const afterResetTick = hub.world.snapshot()
    expect(
      Math.hypot(
        afterResetTick.latitude - moved.latitude,
        afterResetTick.longitude - moved.longitude,
      ),
    ).toBeLessThan(0.00005)

    const boardB = await hub.create({ name: 'Board B', recording: RECORDING })
    hub.applyWorld({ type: 'follow', target: boardB.id })
    boardB.ride.input.leftPad = true
    boardB.ride.input.rightPad = true
    boardB.ride.setCruise(15)
    hub.tick(20)
    const afterBoardSwitch = hub.world.snapshot()
    expect(
      Math.hypot(
        afterBoardSwitch.latitude - afterResetTick.latitude,
        afterBoardSwitch.longitude - afterResetTick.longitude,
      ),
    ).toBeLessThan(0.00005)

    await hub.remove(boardB.id)
    expect(hub.world.snapshot().follow).toBe('auto')
    await hub.close()
  })

  test('emits only recorded fixes in replay, zeroes speed on live switch, and respects accuracy overrides', async () => {
    const hub = new VirtualHub({ recording: RECORDING, seed: 1 })
    const board = await hub.create({ recording: RECORDING })
    const fixes: Array<{ accuracyM?: number | null; altitudeM?: number | null }> = []
    hub.subscribeWorld((msg) => {
      if (msg.type === 'fix') fixes.push(msg.fix)
    })

    board.ride.startReplay()
    for (let i = 0; i < 600; i++) hub.tick(50)
    expect(fixes.length).toBeGreaterThan(0)
    expect(fixes.every((f) => f.altitudeM !== 120)).toBe(true)

    fixes.length = 0
    hub.applyWorld({ type: 'accuracy', accuracyM: 4 })
    for (let i = 0; i < 100; i++) hub.tick(50)
    expect(fixes.length).toBeGreaterThan(0)
    expect(fixes.every((f) => f.accuracyM === 4)).toBe(true)

    hub.applyWorld({ type: 'gps-mode', mode: 'weak', accuracyM: 35 })
    hub.applyWorld({ type: 'accuracy', accuracyM: 5 })
    expect(hub.world.snapshot().accuracyM).toBe(21)

    const replayPos = hub.world.snapshot()
    board.ride.startLive()
    expect(board.ride.snapshot().speedKmh).toBe(0)
    hub.tick(20)
    expect(hub.world.snapshot().latitude).toBeCloseTo(replayPos.latitude, 6)
    expect(hub.world.snapshot().longitude).toBeCloseTo(replayPos.longitude, 6)
    await hub.close()
  })

  test('runs WORLD_COMMANDS cleanly', async () => {
    const hub = new VirtualHub({ recording: RECORDING, seed: 1 })
    const board = await hub.create({ recording: RECORDING })
    const results = runLine(
      `gps weak 38; jitter 5; pos 52.23 21.01; heading 135; follow ${board.id}`,
      WORLD_COMMANDS,
      {
        world: hub.world,
        apply: (control) => hub.applyWorld(control),
        resolveBoard: (id) => hub.get(id)?.id,
      },
    )
    expect(results.every((r) => r.ok)).toBe(true)
    expect(hub.world.snapshot()).toMatchObject({
      gpsMode: 'weak',
      accuracyM: 38,
      jitterM: 5,
      latitude: 52.23,
      longitude: 21.01,
      headingMode: 'fixed',
      headingDeg: 135,
      follow: board.id,
    })
    await hub.close()
  })
})

describe('VirtualHub /world server endpoints', () => {
  let running: VirtualHubServer | null = null

  afterEach(async () => {
    await running?.stop()
    running = null
  })

  test('streams /world WebSocket and handles /api/world commands', async () => {
    running = await startServer({
      port: 0,
      lan: false,
      recording: RECORDING,
      seed: 1,
      initial: { recording: RECORDING },
    })
    const base = running.server.url.toString().replace(/\/$/, '')
    const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/world`)
    try {
      const initialWorld = await nextWsMessage(ws, (m) => m.type === 'world')
      expect(initialWorld).toMatchObject({ type: 'world', gpsActive: true })

      const headingPromise = nextWsMessage(ws, (m) => m.type === 'heading')
      const cmdRes = await fetch(`${base}/api/world/command`, {
        method: 'POST',
        body: JSON.stringify({ line: 'gps weak 45; heading 210' }),
      })
      expect(cmdRes.status).toBe(200)
      const cmdBody = (await cmdRes.json()) as { world: WorldSnapshot }
      expect(cmdBody.world).toMatchObject({ gpsMode: 'weak', accuracyM: 45, headingDeg: 210 })
      expect(await headingPromise).toEqual({ type: 'heading', headingDeg: 210 })

      const getRes = await fetch(`${base}/api/world`)
      expect(getRes.status).toBe(200)
      expect((await getRes.json()) as WorldSnapshot).toMatchObject({
        gpsMode: 'weak',
        accuracyM: 45,
        headingDeg: 210,
      })
    } finally {
      ws.close()
    }
  })
})
