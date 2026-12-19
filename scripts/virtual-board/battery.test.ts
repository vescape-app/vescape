import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'

import contract from '../../modules/vescape-core/shared/ssbms-protocol-contract.json'
import { answerSsbms, type BatteryState, type HubBattery } from './battery.ts'
import type { CommandResult } from './commands.ts'
import type { HubMessage } from './hub.ts'
import { encodeFrame } from './protocol.ts'
import { startServer, type VirtualHubServer } from './server.ts'

const bytes = (text: string) => Uint8Array.from(Buffer.from(text, 'hex'))
const hex = (value: Uint8Array | null) => value && Buffer.from(value).toString('hex')
const cellsMv = (count: number) => Array.from({ length: count }, () => 3900)

describe('answerSsbms', () => {
  for (const { name, voltages, countReply, request, notifications } of contract.cases) {
    if (!voltages) continue
    test(`answers as ${name}`, () => {
      const cells = voltages.map((volts) => Math.round(volts * 1000))
      expect(hex(answerSsbms(bytes(contract.countRequest), cells).frame)).toBe(countReply)
      expect(notifications.join('')).toEndWith(hex(answerSsbms(bytes(request), cells).frame)!)
    })
  }

  test('refuses anything but the two known reads', () => {
    const verdict = (request: string) => answerSsbms(bytes(request), cellsMv(20)).verdict
    expect(verdict('160600200014c4ad')).toBe('not-a-read')
    expect(verdict('1610')).toBe('not-a-read')
    expect(verdict('160300200014c4ae')).toBe('malformed')
    expect(verdict('1603002000')).toBe('malformed')
    expect(verdict('16030020002013db')).toBe('unknown-register')
  })
})

describe('virtual batteries', () => {
  let running: VirtualHubServer
  let base: string

  beforeAll(async () => {
    running = await startServer({
      port: 0,
      lan: false,
      recording: 'replay-thor301',
      seed: 1,
      initial: { recording: 'replay-thor301' },
      log: () => {},
    })
    base = `127.0.0.1:${running.server.port}`
  })

  afterAll(() => running.stop())

  afterEach(() => {
    for (const battery of running.hub.listBatteries()) running.hub.removeBattery(battery)
  })

  const post = (path: string, body: unknown) =>
    fetch(`http://${base}${path}`, { method: 'POST', body: JSON.stringify(body) })

  const command = async (line: string) =>
    (await (await post('/api/batteries/ssbms-virtual/command', { line })).json()) as {
      results: CommandResult[]
      state: BatteryState
    }

  const until = async (done: () => boolean) => {
    for (let i = 0; i < 200 && !done(); i++) await Bun.sleep(5)
    expect(done()).toBe(true)
  }

  function connect(path = '/battery?id=vbat:ssbms-virtual') {
    const ws = new WebSocket(`ws://${base}${path}`)
    ws.binaryType = 'arraybuffer'
    const app = { ws, texts: [] as unknown[], chunks: [] as string[], closed: false }
    ws.onmessage = ({ data }) => {
      if (typeof data === 'string') app.texts.push(JSON.parse(data))
      else app.chunks.push(Buffer.from(data as ArrayBuffer).toString('hex'))
    }
    ws.onclose = () => (app.closed = true)
    return app
  }

  test('reads cells over the wire, whole or split, and reports the signal', async () => {
    await post('/api/batteries', { cells: 20 })
    const app = connect()
    await until(() => app.texts.length === 1)
    app.ws.send(JSON.stringify({ type: 'rssi' }))
    app.ws.send(bytes(contract.countRequest))
    await until(() => app.chunks.length === 1 && app.texts.length === 2)
    expect(app.texts).toEqual([{ type: 'ready' }, { type: 'rssi', rssi: -60 }])
    expect(app.chunks).toEqual(['16030200020014e820'])
    await command('split 20')
    app.ws.send(bytes('160300200014c4ad'))
    await until(() => app.chunks.length === 4)
    expect(app.chunks.map((chunk) => chunk.length / 2)).toEqual([8 + 1, 20, 20, 7])
    app.ws.close()
  })

  test('counts requests that are not reads and never answers them', async () => {
    await post('/api/batteries', {})
    const app = connect()
    await until(() => app.texts.length === 1)
    app.ws.send(bytes('160600200014c4ad'))
    app.ws.send(encodeFrame(Uint8Array.of(0)))
    const battery = running.hub.getBattery('ssbms-virtual')!
    await until(() => battery.state().counts.requests === 2)
    expect(battery.state()).toMatchObject({
      counts: { requests: 2, replies: 0, unsafe: 1 },
      requests: [{ verdict: 'not-a-read' }, { verdict: 'malformed' }],
    })
    expect(app.chunks).toEqual([])
    app.ws.close()
  })

  test('mute and corrupt break replies without dropping the link', async () => {
    await post('/api/batteries', { cells: 20 })
    const app = connect()
    await until(() => app.texts.length === 1)
    await command('mute 1')
    app.ws.send(bytes(contract.countRequest))
    const battery = running.hub.getBattery('ssbms-virtual')!
    await until(() => battery.state().counts.requests === 1)
    await command('mute off; corrupt on')
    app.ws.send(bytes(contract.countRequest))
    await until(() => app.chunks.length === 1)
    expect(app.chunks[0]).not.toBe('16030200020014e820')
    expect(app.closed).toBe(false)
    app.ws.close()
  })

  test('drops, refuses and withdraws like a battery out of reach', async () => {
    const hub = connect('/hub')
    await until(() => hub.texts.length === 3)
    await post('/api/batteries', {})
    const first = connect()
    await until(() => first.texts.length === 1)
    const second = connect()
    await until(() => second.closed)
    expect(second.texts).toEqual([])

    await command('drop')
    await until(() => first.closed)
    const again = connect()
    await until(() => again.texts.length === 1)
    await command('range out')
    await until(() => again.closed)
    const refused = connect()
    await until(() => refused.closed)
    expect(refused.texts).toEqual([])
    await command('range in')
    await post('/api/batteries/ssbms-virtual/power', { on: false })
    const events = () =>
      (hub.texts as HubMessage[]).filter(
        (message) => !['boards', 'batteries'].includes(message.type),
      )
    await until(() => events().length === 5)
    expect(events().slice(1)).toMatchObject([
      { type: 'advertise', battery: { id: 'vbat:ssbms-virtual', powered: true } },
      { type: 'withdraw', id: 'vbat:ssbms-virtual', reason: 'out-of-range' },
      { type: 'advertise', battery: { id: 'vbat:ssbms-virtual' } },
      { type: 'withdraw', id: 'vbat:ssbms-virtual', reason: 'power-off' },
    ])
    hub.ws.close()
  })

  test("follows a board's pack until the board is removed", async () => {
    const board = await running.hub.create({ name: 'Pack', recording: 'replay-thor301' })
    const created = await post('/api/batteries', { follow: 'pack' })
    expect((await created.json()) as HubBattery).toMatchObject({ follow: 'vb:pack' })
    board.ride.setCells(18)
    Object.assign(board.ride.overrides, { weakCell: 3, weakCellSagMv: 200 })
    const battery = running.hub.getBattery('ssbms-virtual')!
    const { cellVoltages } = battery.state()
    expect(cellVoltages).toHaveLength(18)
    expect(Math.min(...cellVoltages)).toBe(cellVoltages[3])
    expect((await command('cells 10')).results).toMatchObject([{ ok: false }])
    await running.hub.remove(board.id)
    expect(battery.state()).toMatchObject({ follow: null })
    expect((await command('cells 10; weak 4 180')).state.cellVoltages[3]).toBeCloseTo(3.72)
  })

  test('rejects specs the app could not use', async () => {
    for (const spec of [
      { cells: 33 },
      { follow: 'nope' },
      { name: 'Pack' },
      { cells: 4, follow: 'x' },
    ])
      expect((await post('/api/batteries', spec)).status).toBe(400)
    expect((await fetch(`http://${base}/battery?id=vbat:nope`)).status).toBe(404)
  })
})
