import { networkInterfaces } from 'node:os'
import { parseArgs } from 'node:util'
import { $ } from 'bun'

import page from './page/index.html'
import type { AppMessage, AppPort } from './board.ts'
import { BOARD_COMMANDS, runLine } from './commands.ts'
import { VirtualBoard, seededRandom } from './board.ts'
import type { AndroidPhone, Control, VirtualBoardState } from './control.ts'
import { SCENARIOS, applyControl } from './control.ts'
import { loadRecording } from './profile.ts'
import { RideModel } from './ride.ts'

const TICK_MS = 20
const UI_PUBLISH_MS = 50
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

function badRequest(error: string): Response {
  return Response.json({ error }, { status: 400 })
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

async function launchAndroid(serial: string | null): Promise<string[]> {
  const phones = (await listAndroidPhones()).filter(
    (phone) => serial == null || phone.serial === serial,
  )
  if (phones.length === 0)
    throw new Error(serial ? `No phone ${serial}` : 'No adb device connected')
  const launched: string[] = []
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
    '/api/hardware': (req) =>
      authorized(new URL(req.url))
        ? Response.json(hardware())
        : new Response('Bad token', { status: 401 }),
    '/api/command': {
      POST: async (req) => {
        const usage = 'send {"line": "<commands>"}'
        let body: unknown
        try {
          body = await req.json()
        } catch {
          return badRequest(usage)
        }
        const line = body != null && typeof body === 'object' && 'line' in body ? body.line : null
        if (typeof line !== 'string') return badRequest(usage)
        const results = runLine(line, BOARD_COMMANDS, {
          state,
          send: (control) => applyControl(control, board, ride),
        })
        return Response.json({ results, state: state() })
      },
    },
    '/api/traffic': (req) => {
      const sinceMs = Number(new URL(req.url).searchParams.get('sinceMs') ?? 0)
      if (!Number.isFinite(sinceMs)) return badRequest('sinceMs must be a number')
      return Response.json(board.trafficSince(sinceMs))
    },
    '/api/android-phones': async () => Response.json(await listAndroidPhones()),
    '/api/launch/:target': {
      POST: async (req) => {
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
          return Response.json(
            { error: error instanceof Error ? error.message : String(error) },
            { status: 500 },
          )
        }
      },
    },
  },
  fetch(req, bun) {
    const url = new URL(req.url)
    if (url.pathname === '/board') {
      if (!authorized(url)) return new Response('Bad token', { status: 401 })
      if (bun.upgrade(req, { data: { role: 'app' } satisfies Socket })) return undefined
    }
    if (url.pathname === '/ui' && bun.upgrade(req, { data: { role: 'ui' } satisfies Socket }))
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

let lastTickMs = performance.now()
setInterval(() => {
  const nowMs = performance.now()
  ride.step(Math.min(nowMs - lastTickMs, 200))
  lastTickMs = nowMs
  board.sendFixes(ride.takeFixes())
}, TICK_MS)

setInterval(() => server.publish('ui', JSON.stringify(state())), UI_PUBLISH_MS)

console.log(`[virtual-board] ${profile.name} control page: ${server.url}`)
console.log(`[virtual-board] app link (adb reverse / simulator): ${links().local}`)
if (links().lan) console.log(`[virtual-board] app link (LAN): ${links().lan}`)
