import type { Server, ServerWebSocket } from 'bun'
import { networkInterfaces } from 'node:os'
import { parseArgs } from 'node:util'
import { $ } from 'bun'

import page from './page/index.html'
import { BATTERY_COMMANDS, type BatteryPort, type VirtualBattery } from './battery.ts'
import type { AppMessage, AppPort, VirtualBoard } from './board.ts'
import { BOARD_COMMANDS, runBoardLine, runLine } from './commands.ts'
import type { AndroidPhone, Control, VirtualBoardState } from './control.ts'
import { SCENARIOS, applyControl } from './control.ts'
import { firmwareCatalog, type FirmwareLauncher, type EmulatedPair } from './emulated.ts'
import { SpecError, VirtualHub, type BoardSpec } from './hub.ts'
import { fixtureRecordings, type BoardProfile } from './profile.ts'
import { WORLD_COMMANDS } from './world.ts'

const TICK_MS = 20
const UI_PUBLISH_MS = 50
const ANDROID_PACKAGES = ['app.vescape.dev', 'app.vescape']
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const BOARD_REMOVED_CLOSE = 4404
const APP_REPLACED_CLOSE = 4409

export interface ServerOptions {
  port: number
  lan: boolean
  recording: string
  seed: number
  initial: BoardSpec | null
  loadProfile?: (name: string) => Promise<BoardProfile>
  launcher?: (pair: EmulatedPair) => FirmwareLauncher
  log?: (line: string) => void
}

type Socket =
  | { role: 'app'; board: VirtualBoard; port?: AppPort }
  | { role: 'ui'; board: VirtualBoard }
  | { role: 'battery'; battery: VirtualBattery; port?: BatteryPort }
  | { role: 'hub' }
  | { role: 'world' }

export interface VirtualHubServer {
  server: Server<Socket>
  hub: VirtualHub
  links(): { local: string; lan: string | null }
  stop(): Promise<void>
}

function lanAddress(): string | null {
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === 'IPv4' && !entry.internal) return entry.address
    }
  }
  return null
}

function badRequest(error: string, status = 400): Response {
  return Response.json({ error }, { status })
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function jsonBody(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await req.json()
    return body != null && typeof body === 'object' ? (body as Record<string, unknown>) : null
  } catch {
    return null
  }
}

async function listAndroidPhones(): Promise<AndroidPhone[]> {
  const listed = await $`adb devices`.quiet().nothrow().text()
  const serials = listed
    .split('\n')
    .slice(1)
    .map((line) => line.split('\t'))
    .filter(([, status]) => status?.trim() === 'device')
    .map(([serial]) => serial)
  const phones = await Promise.all(
    serials.map(async (serial): Promise<AndroidPhone | null> => {
      const shell = (command: string) =>
        $`adb -s ${serial} shell ${command}`.quiet().nothrow().text()
      if ((await shell('getprop ro.build.characteristics')).includes('watch')) return null
      const packages = (await shell('pm list packages app.vescape')).split('\n')
      const app =
        ANDROID_PACKAGES.find((name) =>
          packages.some((line) => line.trim() === `package:${name}`),
        ) ?? null
      const debuggable =
        app != null &&
        (await $`adb -s ${serial} shell run-as ${app} true`.quiet().nothrow()).exitCode === 0
      const avd = serial.startsWith('emulator-')
        ? (await $`adb -s ${serial} emu avd name`.quiet().nothrow().text()).split('\n')[0].trim()
        : ''
      const name = avd || (await shell('getprop ro.product.model')).trim() || serial
      return { serial, name, app, debuggable }
    }),
  )
  return phones.filter((phone) => phone != null)
}

export async function startServer(options: ServerOptions): Promise<VirtualHubServer> {
  const log = options.log ?? ((line: string) => console.log(`[virtual-board] ${line}`))
  const token = crypto.randomUUID()
  const hub = new VirtualHub({
    recording: options.recording,
    seed: options.seed,
    loadProfile: options.loadProfile,
    launcher: options.launcher,
    log,
  })
  if (options.initial) await hub.create(options.initial)

  const sockets = new Set<ServerWebSocket<Socket>>()

  function deepLink(host: string, port: number): string {
    const url = `http://${host}:${port}`
    return `vescape://dev/virtual-board?url=${encodeURIComponent(url)}&token=${token}`
  }

  function links() {
    const lan = options.lan ? lanAddress() : null
    return {
      local: deepLink('127.0.0.1', server.port!),
      lan: lan ? deepLink(lan, server.port!) : null,
    }
  }

  function state(board: VirtualBoard): VirtualBoardState {
    const { ride } = board
    return {
      hardware: board.hardware(),
      board: board.status(),
      ride: ride.snapshot(),
      input: ride.input,
      settings: ride.settings,
      overrides: ride.overrides,
      world: hub.world.snapshot(),
      scenarios: SCENARIOS,
      links: links(),
    }
  }

  function local(req: Request): boolean {
    const address = server.requestIP(req)?.address
    return address != null && LOOPBACK.has(address)
  }

  function localOnly<Req extends Request>(
    handler: (req: Req, bun: Server<Socket>) => Response | Promise<Response>,
  ) {
    return (req: Req, bun: Server<Socket>) =>
      local(req) ? handler(req, bun) : badRequest('control API is loopback only', 403)
  }

  function live(board: VirtualBoard): boolean {
    return hub.get(board.id) === board
  }

  function boardFor(id: string | undefined): VirtualBoard | Response {
    const board = hub.get(id == null ? undefined : decodeURIComponent(id))
    return board ?? badRequest(id ? `no board ${decodeURIComponent(id)}` : 'no boards', 404)
  }

  function batteryFor(id: string): VirtualBattery | Response {
    const name = decodeURIComponent(id)
    return hub.getBattery(name) ?? badRequest(`no battery ${name}`, 404)
  }

  async function launchAndroid(serial: string | null): Promise<string[]> {
    const phones = (await listAndroidPhones()).filter(
      (phone) => serial == null || phone.serial === serial,
    )
    if (phones.length === 0)
      throw new Error(serial ? `No phone ${serial}` : 'No adb device connected')
    const launched: string[] = []
    const port = server.port!
    for (const phone of phones) {
      if (!phone.app) continue
      await $`adb -s ${phone.serial} reverse tcp:${port} tcp:${port}`.quiet()
      await $`adb -s ${phone.serial} shell am start -a android.intent.action.VIEW -d ${`'${links().local}'`} ${phone.app}`.quiet()
      launched.push(`${phone.name} (${phone.app})`)
    }
    if (launched.length === 0) throw new Error('No Vescape app installed on the connected devices')
    return launched
  }

  async function launchIos(): Promise<string[]> {
    await $`xcrun simctl openurl booted ${links().local}`.quiet()
    return ['booted simulator']
  }

  function closeBoardSockets(board: VirtualBoard): void {
    for (const ws of sockets)
      if ((ws.data.role === 'app' || ws.data.role === 'ui') && ws.data.board === board)
        ws.close(BOARD_REMOVED_CLOSE, 'board removed')
  }

  const server: Server<Socket> = Bun.serve({
    hostname: options.lan ? '0.0.0.0' : '127.0.0.1',
    port: options.port,
    development: { hmr: true, console: true },
    routes: {
      '/': page,
      '/api/hardware': (req) => {
        const board = boardFor(new URL(req.url).searchParams.get('id') ?? undefined)
        return board instanceof Response ? board : Response.json(board.hardware())
      },
      '/api/firmware': localOnly(async () =>
        Response.json({ ...(await firmwareCatalog()), recordings: await fixtureRecordings() }),
      ),
      '/api/boards': {
        GET: localOnly(() => Response.json(hub.list().map((board) => hub.describe(board)))),
        POST: localOnly(async (req, bun) => {
          bun.timeout(req, 0)
          const body = await jsonBody(req)
          if (!body) return badRequest('send a JSON board spec')
          const text = (key: string) => (typeof body[key] === 'string' ? body[key] : undefined)
          const spec: BoardSpec = {
            name: text('name'),
            recording: text('recording'),
            vesc: text('vesc'),
            refloat: text('refloat'),
            topology: text('topology'),
            powered: typeof body.powered === 'boolean' ? body.powered : undefined,
            rssi: typeof body.rssi === 'number' ? body.rssi : undefined,
          }
          try {
            const board = await hub.create(spec)
            log(`added ${board.id} (${board.name})`)
            return Response.json(hub.describe(board), { status: 201 })
          } catch (error) {
            return badRequest(errorMessage(error), error instanceof SpecError ? 400 : 500)
          }
        }),
      },
      '/api/boards/:id': {
        DELETE: localOnly(async (req) => {
          const board = boardFor(req.params.id)
          if (board instanceof Response) return board
          closeBoardSockets(board)
          await hub.remove(board.id)
          log(`removed ${board.id}`)
          return new Response(null, { status: 204 })
        }),
      },
      '/api/boards/:id/power': {
        POST: localOnly(async (req, bun) => {
          bun.timeout(req, 0)
          const board = boardFor(req.params.id)
          if (board instanceof Response) return board
          const body = await jsonBody(req)
          if (typeof body?.on !== 'boolean') return badRequest('send {"on": true|false}')
          try {
            await hub.power(board, body.on)
          } catch (error) {
            return badRequest(errorMessage(error), 500)
          }
          return Response.json(hub.describe(board))
        }),
      },
      '/api/boards/:id/state': localOnly((req) => {
        const board = boardFor(req.params.id)
        return board instanceof Response ? board : Response.json(state(board))
      }),
      '/api/boards/:id/command': {
        POST: localOnly(async (req) => {
          const board = boardFor(req.params.id)
          if (board instanceof Response) return board
          const line = (await jsonBody(req))?.line
          if (typeof line !== 'string') return badRequest('send {"line": "<commands>"}')
          const results = runBoardLine(line, BOARD_COMMANDS, {
            state: () => state(board),
            send: (control) => applyControl(control, board, (world) => hub.applyWorld(world)),
          })
          return Response.json({ results, state: state(board) })
        }),
      },
      '/api/boards/:id/traffic': localOnly((req) => {
        const board = boardFor(req.params.id)
        if (board instanceof Response) return board
        const sinceMs = Number(new URL(req.url).searchParams.get('sinceMs') ?? 0)
        if (!Number.isFinite(sinceMs)) return badRequest('sinceMs must be a number')
        return Response.json(board.trafficSince(sinceMs))
      }),
      '/api/batteries': {
        GET: localOnly(() =>
          Response.json(hub.listBatteries().map((battery) => battery.describe())),
        ),
        POST: localOnly(async (req) => {
          const body = await jsonBody(req)
          if (!body) return badRequest('send a JSON battery spec')
          try {
            const battery = hub.createBattery({
              name: typeof body.name === 'string' ? body.name : undefined,
              follow: typeof body.follow === 'string' ? body.follow : undefined,
              cells: typeof body.cells === 'number' ? body.cells : undefined,
            })
            log(`added ${battery.id} (${battery.name})`)
            return Response.json(battery.describe(), { status: 201 })
          } catch (error) {
            return badRequest(errorMessage(error), error instanceof SpecError ? 400 : 500)
          }
        }),
      },
      '/api/batteries/:id': {
        DELETE: localOnly((req) => {
          const battery = batteryFor(req.params.id)
          if (battery instanceof Response) return battery
          hub.removeBattery(battery)
          log(`removed ${battery.id}`)
          return new Response(null, { status: 204 })
        }),
      },
      '/api/batteries/:id/power': {
        POST: localOnly(async (req) => {
          const battery = batteryFor(req.params.id)
          if (battery instanceof Response) return battery
          const on = (await jsonBody(req))?.on
          if (typeof on !== 'boolean') return badRequest('send {"on": true|false}')
          hub.changeBattery(battery, () => battery.setPowered(on))
          return Response.json(battery.describe())
        }),
      },
      '/api/batteries/:id/state': localOnly((req) => {
        const battery = batteryFor(req.params.id)
        return battery instanceof Response ? battery : Response.json(battery.state())
      }),
      '/api/batteries/:id/command': {
        POST: localOnly(async (req) => {
          const battery = batteryFor(req.params.id)
          if (battery instanceof Response) return battery
          const line = (await jsonBody(req))?.line
          if (typeof line !== 'string') return badRequest('send {"line": "<commands>"}')
          const results = hub.changeBattery(battery, () =>
            runLine(line, BATTERY_COMMANDS, { battery, board: (id) => hub.followable(id) }),
          )
          return Response.json({ results, state: battery.state() })
        }),
      },
      '/api/world': localOnly(() => Response.json(hub.world.snapshot())),
      '/api/world/command': {
        POST: localOnly(async (req) => {
          const line = (await jsonBody(req))?.line
          if (typeof line !== 'string') return badRequest('send {"line": "<commands>"}')
          const results = runLine(line, WORLD_COMMANDS, {
            world: hub.world,
            apply: (control) => hub.applyWorld(control),
            resolveBoard: (id) => hub.get(id)?.id,
          })
          return Response.json({ results, world: hub.world.snapshot() })
        }),
      },
      '/api/android-phones': localOnly(async () => Response.json(await listAndroidPhones())),
      '/api/launch/:target': {
        POST: localOnly(async (req) => {
          const { target } = req.params
          if (target !== 'android' && target !== 'ios') return badRequest('target: android or ios')
          try {
            return Response.json({
              launched:
                target === 'ios'
                  ? await launchIos()
                  : await launchAndroid(new URL(req.url).searchParams.get('serial')),
            })
          } catch (error) {
            return badRequest(errorMessage(error), 500)
          }
        }),
      },
    },
    fetch(req, bun) {
      const url = new URL(req.url)
      if (url.pathname === '/hub') {
        if (bun.upgrade(req, { data: { role: 'hub' } satisfies Socket })) return undefined
        return badRequest('expected a WebSocket upgrade')
      }
      if (url.pathname === '/world') {
        if (bun.upgrade(req, { data: { role: 'world' } satisfies Socket })) return undefined
        return badRequest('expected a WebSocket upgrade')
      }
      if (url.pathname === '/battery') {
        const battery = batteryFor(url.searchParams.get('id') ?? '')
        if (battery instanceof Response) return battery
        if (bun.upgrade(req, { data: { role: 'battery', battery } satisfies Socket }))
          return undefined
        return badRequest('expected a WebSocket upgrade')
      }
      if (url.pathname === '/board' || url.pathname === '/ui') {
        if (url.pathname === '/ui' && !local(req))
          return badRequest('control page is loopback only', 403)
        const board = boardFor(url.searchParams.get('id') ?? undefined)
        if (board instanceof Response) return board
        const data: Socket =
          url.pathname === '/board' ? { role: 'app', board } : { role: 'ui', board }
        if (bun.upgrade(req, { data })) return undefined
        return badRequest('expected a WebSocket upgrade')
      }
      return new Response('Not found', { status: 404 })
    },
    websocket: {
      data: {} as Socket,
      open(ws) {
        sockets.add(ws)
        const { data } = ws
        if (data.role === 'hub') {
          ws.subscribe('hub')
          for (const message of hub.snapshot()) ws.send(JSON.stringify(message))
          return
        }
        if (data.role === 'world') {
          ws.subscribe('world')
          for (const message of hub.worldSnapshot()) ws.send(JSON.stringify(message))
          return
        }
        if (data.role === 'battery') {
          const { battery } = data
          const port: BatteryPort = {
            text: (message) => ws.send(JSON.stringify(message)),
            binary: (bytes) => ws.send(bytes),
            close: () => ws.close(),
          }
          if (hub.getBattery(battery.id) !== battery || !battery.attach(port)) return ws.close()
          data.port = port
          log(`app attached to ${battery.id}`)
          return
        }
        const { board } = data
        if (!live(board)) return ws.close(BOARD_REMOVED_CLOSE, 'board removed')
        if (data.role === 'ui') {
          ws.subscribe(`ui:${board.id}`)
          ws.send(JSON.stringify(state(board)))
          return
        }
        for (const other of sockets)
          if (other !== ws && other.data.role === 'app' && other.data.board === board)
            other.close(APP_REPLACED_CLOSE, 'another app attached')
        data.port = {
          text: (message) => ws.send(JSON.stringify(message)),
          binary: (bytes) => ws.send(bytes),
        }
        board.attach(data.port)
        log(`app attached to ${board.id}`)
      },
      message(ws, message) {
        const { data } = ws
        if (data.role === 'battery') {
          if (!data.port) return
          if (typeof message === 'string')
            data.battery.handleText(data.port, (JSON.parse(message) as { type?: unknown }).type)
          else data.battery.handleBinary(data.port, new Uint8Array(message))
          return
        }
        if (data.role === 'hub' || data.role === 'world' || !live(data.board)) return
        const { board } = data
        if (data.role === 'ui') {
          if (typeof message !== 'string') return
          try {
            applyControl(JSON.parse(message) as Control, board, (world) => hub.applyWorld(world))
          } catch (error) {
            log(`${board.id}: ${errorMessage(error)}`)
          }
          return
        }
        if (!data.port || !board.owns(data.port)) return
        if (typeof message === 'string') board.handleText(JSON.parse(message) as AppMessage)
        else board.handleBinary(new Uint8Array(message))
      },
      close(ws) {
        sockets.delete(ws)
        const { data } = ws
        if (data.role === 'battery') {
          if (data.port) data.battery.detach(data.port)
          return
        }
        if (data.role !== 'app' || !data.port || !data.board.owns(data.port)) return
        data.board.detach(data.port)
        log(`app detached from ${data.board.id}`)
      },
    },
  })

  const unsubscribe = hub.subscribe((message) => server.publish('hub', JSON.stringify(message)))
  const unsubscribeWorld = hub.subscribeWorld((message) =>
    server.publish('world', JSON.stringify(message)),
  )
  let lastTickMs = performance.now()
  const ticker = setInterval(() => {
    const nowMs = performance.now()
    hub.tick(Math.min(nowMs - lastTickMs, 200))
    lastTickMs = nowMs
  }, TICK_MS)
  const publisher = setInterval(() => {
    for (const board of hub.list()) {
      const topic = `ui:${board.id}`
      if (server.subscriberCount(topic) > 0) server.publish(topic, JSON.stringify(state(board)))
    }
  }, UI_PUBLISH_MS)

  let stopped: Promise<void> | null = null
  return {
    server,
    hub,
    links,
    stop() {
      stopped ??= (async () => {
        clearInterval(ticker)
        clearInterval(publisher)
        unsubscribe()
        unsubscribeWorld()
        await server.stop(true)
        await hub.close()
      })()
      return stopped
    },
  }
}

async function main(): Promise<void> {
  const { values: args } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      port: { type: 'string', default: '7878' },
      lan: { type: 'boolean', default: false },
      recording: { type: 'string', default: 'replay-thor301' },
      seed: { type: 'string', default: '1' },
      vesc: { type: 'string' },
      refloat: { type: 'string' },
      topology: { type: 'string' },
      'fw-list': { type: 'boolean', default: false },
    },
  })
  if (args['fw-list']) {
    console.log(JSON.stringify(await firmwareCatalog(), null, 2))
    return
  }
  const running = await startServer({
    port: Number(args.port),
    lan: args.lan,
    recording: args.recording,
    seed: Number(args.seed),
    initial: {
      recording: args.vesc ? undefined : args.recording,
      vesc: args.vesc,
      refloat: args.refloat,
      topology: args.topology,
    },
  })
  const { server, hub, links } = running
  const board = hub.get(undefined)!
  console.log(`[virtual-board] hub control page: ${server.url}`)
  console.log(`[virtual-board] ${board.id} (${board.name}) on ws /board?id=${board.id}`)
  console.log(`[virtual-board] app link (adb reverse / simulator): ${links().local}`)
  if (links().lan) console.log(`[virtual-board] app link (LAN): ${links().lan}`)
}

if (import.meta.main) await main()
