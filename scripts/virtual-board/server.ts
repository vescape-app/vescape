import { networkInterfaces } from 'node:os'
import { parseArgs } from 'node:util'
import { $ } from 'bun'

import page from './page/index.html'
import type { AppMessage, AppPort } from './board.ts'
import { VirtualBoard, seededRandom } from './board.ts'
import type { Control, VirtualBoardState } from './control.ts'
import { SCENARIOS, applyControl } from './control.ts'
import { listRecordings, loadRecording } from './profile.ts'
import { RideModel } from './ride.ts'

const TICK_MS = 20
const UI_PUBLISH_MS = 100
const ANDROID_PACKAGES = ['app.vescape.dev', 'app.vescape']

const { values: args } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    port: { type: 'string', default: '7878' },
    lan: { type: 'boolean', default: false },
    recording: { type: 'string', default: 'replay-thor301' },
    seed: { type: 'string', default: '1' },
  },
})

const port = Number(args.port)
const token = crypto.randomUUID()
const profile = await loadRecording(args.recording)
const ride = new RideModel(profile)
const board = new VirtualBoard(profile, ride, seededRandom(Number(args.seed)))

type Socket = { role: 'app' } | { role: 'ui' }

function lanAddress(): string | null {
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === 'IPv4' && !entry.internal) return entry.address
    }
  }
  return null
}

function deepLink(host: string): string {
  const url = `http://${host}:${port}`
  return `vescape://dev/virtual-board?url=${encodeURIComponent(url)}&token=${token}`
}

function links() {
  const lan = args.lan ? lanAddress() : null
  return { local: deepLink('127.0.0.1'), lan: lan ? deepLink(lan) : null }
}

function hardware() {
  return {
    ...profile.hardware,
    deviceName: `Virtual ${profile.hardware.deviceName}`,
    hasBms: board.faults.bmsEnabled,
  }
}

function state(): VirtualBoardState {
  return {
    recording: profile.name,
    hardware: hardware(),
    board: board.status(),
    ride: ride.snapshot(),
    input: ride.input,
    settings: ride.settings,
    overrides: ride.overrides,
    scenarios: SCENARIOS,
    links: links(),
  }
}

async function launchAndroid(): Promise<string[]> {
  const listed = await $`adb devices`.quiet().nothrow().text()
  const serials = listed
    .split('\n')
    .slice(1)
    .map((line) => line.split('\t'))
    .filter(([, status]) => status?.trim() === 'device')
    .map(([serial]) => serial)
  if (serials.length === 0) throw new Error('No adb device connected')
  const launched: string[] = []
  for (const serial of serials) {
    const characteristics = await $`adb -s ${serial} shell getprop ro.build.characteristics`
      .quiet()
      .nothrow()
      .text()
    if (characteristics.includes('watch')) continue
    await $`adb -s ${serial} reverse tcp:${port} tcp:${port}`.quiet()
    const packages = await $`adb -s ${serial} shell pm list packages app.vescape`
      .quiet()
      .nothrow()
      .text()
    const target = ANDROID_PACKAGES.find((name) =>
      packages.split('\n').some((line) => line.trim() === `package:${name}`),
    )
    if (!target) continue
    await $`adb -s ${serial} shell am start -a android.intent.action.VIEW -d ${`'${links().local}'`} ${target}`.quiet()
    launched.push(`${serial} (${target})`)
  }
  if (launched.length === 0) throw new Error('No Vescape app installed on the connected devices')
  return launched
}

async function launchIos(): Promise<string[]> {
  await $`xcrun simctl openurl booted ${links().local}`.quiet()
  return ['booted simulator']
}

function authorized(url: URL): boolean {
  return url.searchParams.get('token') === token
}

const ports = new Map<unknown, AppPort>()

const server = Bun.serve({
  hostname: args.lan ? '0.0.0.0' : '127.0.0.1',
  port,
  development: { hmr: true, console: true },
  routes: {
    '/': page,
    '/api/state': () => Response.json(state()),
    '/api/recordings': async () => Response.json(await listRecordings()),
    '/api/hardware': (req) =>
      authorized(new URL(req.url))
        ? Response.json(hardware())
        : new Response('Bad token', { status: 401 }),
    '/api/control': {
      POST: async (req) => {
        applyControl((await req.json()) as Control, board, ride)
        return Response.json(state())
      },
    },
    '/api/launch/:target': {
      POST: async (req) => {
        try {
          const launched = req.params.target === 'ios' ? await launchIos() : await launchAndroid()
          return Response.json({ launched })
        } catch (error) {
          return Response.json(
            { error: error instanceof Error ? error.message : String(error) },
            { status: 500 },
          )
        }
      },
    },
  },
  fetch(req, server) {
    const url = new URL(req.url)
    if (url.pathname === '/board') {
      if (!authorized(url)) return new Response('Bad token', { status: 401 })
      if (server.upgrade(req, { data: { role: 'app' } satisfies Socket })) return undefined
    }
    if (url.pathname === '/ui' && server.upgrade(req, { data: { role: 'ui' } satisfies Socket }))
      return undefined
    return new Response('Not found', { status: 404 })
  },
  websocket: {
    data: {} as Socket,
    open(ws) {
      if (ws.data.role === 'ui') {
        ws.subscribe('ui')
        ws.send(JSON.stringify(state()))
        return
      }
      const appPort: AppPort = {
        text: (message) => ws.send(JSON.stringify(message)),
        binary: (bytes) => ws.send(bytes),
      }
      ports.set(ws, appPort)
      board.attach(appPort)
      console.log('[virtual-board] app attached')
    },
    message(ws, message) {
      if (ws.data.role === 'ui') {
        if (typeof message === 'string') applyControl(JSON.parse(message) as Control, board, ride)
        return
      }
      if (typeof message === 'string') board.handleText(JSON.parse(message) as AppMessage)
      else board.handleBinary(new Uint8Array(message))
    },
    close(ws) {
      const appPort = ports.get(ws)
      if (!appPort) return
      ports.delete(ws)
      board.detach(appPort)
      console.log('[virtual-board] app detached')
    },
  },
})

let lastTick = performance.now()
setInterval(() => {
  const now = performance.now()
  ride.step(Math.min(now - lastTick, 200))
  lastTick = now
  board.sendFixes(ride.takeFixes())
}, TICK_MS)

setInterval(() => server.publish('ui', JSON.stringify(state())), UI_PUBLISH_MS)

console.log(`[virtual-board] ${profile.name} control page: ${server.url}`)
console.log(`[virtual-board] app link (adb reverse / simulator): ${links().local}`)
if (links().lan) console.log(`[virtual-board] app link (LAN): ${links().lan}`)
