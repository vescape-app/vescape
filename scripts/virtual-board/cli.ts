import { DASH } from '../../src/helpers/format.ts'
import { BATTERY_COMMANDS, type BatteryState, type HubBattery } from './battery.ts'
import { defaultFaults, type TrafficEntry } from './board.ts'
import { BOARD_COMMANDS, type Command, type CommandResult } from './commands.ts'
import { SCENARIOS, type VirtualBoardState } from './control.ts'
import type { FirmwareCatalog } from './emulated.ts'
import type { BoardSpec, HubBoard } from './hub.ts'
import { RUN_STATE_NAMES, defaultOverrides, type RideInput } from './ride.ts'
import { WORLD_COMMANDS, type WorldSnapshot } from './world.ts'

const FLAGS = new Set([
  'url',
  'port',
  'timeout',
  'since',
  'board',
  'vesc',
  'refloat',
  'recording',
  'topology',
  'battery',
  'follow',
  'cells',
])
const POLL_MS = 100

const USAGE = `Drive the running virtual hub (bun run virtual) from a shell.

  bun run virtual:cli list                     every board: id, power, topology, firmware
  bun run virtual:cli add [name] --vesc 6.05 [--refloat 1.3.1] [--topology can-bridge:98]
  bun run virtual:cli add [name] --recording replay-thor301 [--topology direct]
                                               add a board (emulated firmware or a fixture)
  bun run virtual:cli rm <id>                  remove a board
  bun run virtual:cli power <id> on|off        power a board on (advertise) or off (withdraw)
  bun run virtual:cli fw-list                  firmware and Refloat builds the hub can emulate
  bun run virtual:cli state                    compact JSON of link, ride, power, faults
  bun run virtual:cli wait <cond>… [--timeout 30s]
                                               wait until every condition holds, e.g.
                                               link=linked app!=none state=RUNNING speedKmh>=19
  bun run virtual:cli traffic [--since 10s]    wire frames: counts plus every rare or noted frame
  bun run virtual:cli launch android|ios       open the app on a device pointed at this board
  bun run virtual:cli <command>[; <command>…]  run console commands, e.g. "mount; ride 20"

  bun run virtual:cli battery                  every External Battery: id, power, whose cells
  bun run virtual:cli battery add [name] [--follow <board>] [--cells 20]
                                               add an SSBMS battery, on a board's pack or its own
  bun run virtual:cli battery rm <id>          remove a battery
  bun run virtual:cli battery power <id> on|off
  bun run virtual:cli battery state            compact JSON of link, cells, faults and last requests
  bun run virtual:cli battery wait <cond>…     e.g. linked=true counts.unsafe=0
  bun run virtual:cli battery <command>[; …]   run battery commands, e.g. "cells 32; mute on"

  bun run virtual:cli world                    compact JSON of simulated GPS and compass sensors
  bun run virtual:cli world <command>[; …]     run world commands, e.g. "gps weak; heading 90"

  bun run virtual:cli help                     this text plus every command

  --url http://host:port or --port N           server address (default http://127.0.0.1:7878,
                                               or VIRTUAL_BOARD_URL)
  --board <id>                                 board for state, wait, traffic and commands
                                               (vb:<slug> or <slug>; default: first board)
  --battery <id>                               battery for battery state, wait and commands
                                               (default: first battery)`

type Call = <T>(path: string, init?: RequestInit) => Promise<T>

function parse(argv: string[]): { flags: Record<string, string>; words: string[] } {
  const flags: Record<string, string> = {}
  const words: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const match = argv[i].match(/^--([a-z]+)(?:=(.*))?$/)
    if (!match || !FLAGS.has(match[1])) {
      words.push(argv[i])
      continue
    }
    const value = match[2] ?? argv[++i]
    if (!value) throw new Error(`--${match[1]} needs a value`)
    flags[match[1]] = value
  }
  return { flags, words }
}

function durationMs(text: string | undefined, fallbackMs: number): number {
  if (!text) return fallbackMs
  const match = text.match(/^(\d+(?:\.\d+)?)(ms|s|m)?$/)
  if (!match) throw new Error(`"${text}" is not a duration; use 500ms, 15s or 2m`)
  const value = Number(match[1])
  return match[2] === 'ms' ? value : match[2] === 'm' ? value * 60_000 : value * 1000
}

const round = (value: number, digits: number) => Number(value.toFixed(digits))

function changedFrom<T extends object>(current: T, base: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(current).filter(
      ([key, value]) => JSON.stringify(value) !== JSON.stringify(base[key as keyof T]),
    ),
  ) as Partial<T>
}

function feet(input: RideInput): string {
  if (input.leftPad && input.rightPad) return 'both'
  return input.leftPad ? 'left' : input.rightPad ? 'right' : 'none'
}

function summary(state: VirtualBoardState, view: 'changed' | 'full' = 'changed') {
  const { board, ride } = state
  const shown = <T extends object>(current: T, base: T) =>
    view === 'full' ? current : changedFrom(current, base)
  return {
    board: board.id,
    powered: board.powered,
    link: board.link,
    app: board.attached ? (board.platform ?? 'attached') : 'none',
    inRange: board.faults.inRange,
    state: RUN_STATE_NAMES[ride.state] ?? String(ride.state),
    mode: ride.mode,
    feet: feet(state.input),
    speedKmh: round(ride.speedKmh, 1),
    cruiseKmh: ride.cruiseKmh,
    dutyPct: ride.dutyPct,
    pitchDeg: round(ride.pitchDeg, 1),
    rollDeg: round(ride.rollDeg, 1),
    socPct: round(ride.soc * 100, 1),
    packV: round(ride.batteryVoltageV, 1),
    batteryA: round(ride.batteryCurrentA, 1),
    minCellV: ride.cellVoltages.length ? round(Math.min(...ride.cellVoltages), 3) : null,
    controllerC: round(ride.mosfetTempC, 1),
    motorC: round(ride.motorTempC, 1),
    odometerKm: round(ride.odometerKm, 2),
    counts: board.counts,
    faults: shown(board.faults, defaultFaults()),
    overrides: shown(state.overrides, defaultOverrides()),
    settings: state.settings,
  }
}

function statusLine(state: VirtualBoardState): string {
  const s = summary(state)
  const cruise = s.cruiseKmh == null ? '' : ` cruise=${s.cruiseKmh}`
  return `link=${s.link} app=${s.app} state=${s.state} feet=${s.feet} speedKmh=${s.speedKmh}${cruise} socPct=${s.socPct}`
}

function lookup(source: object, path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>(
      (value, key) =>
        value != null && typeof value === 'object'
          ? (value as Record<string, unknown>)[key]
          : undefined,
      source,
    )
}

interface Condition {
  path: string
  op: string
  expected: string
  text: string
}

function parseCondition(text: string): Condition {
  const match = text.match(/^([\w.]+)(>=|<=|!=|=|>|<)(.+)$/)
  if (!match) throw new Error(`"${text}" is not a condition; use key=value, key>=number, …`)
  return { path: match[1], op: match[2], expected: match[3], text }
}

function holds(value: unknown, condition: Condition): boolean {
  const { op, expected } = condition
  const target = Number(expected)
  if (Number.isFinite(target) && (value == null || typeof value === 'number')) {
    if (value == null) return op === '!='
    if (op === '=') return value === target
    if (op === '!=') return value !== target
    if (op === '>=') return value >= target
    if (op === '<=') return value <= target
    return op === '>' ? value > target : value < target
  }
  if (op !== '=' && op !== '!=') throw new Error(`${condition.text}: ${op} needs a number`)
  const same = String(value).toLowerCase() === expected.toLowerCase()
  return op === '=' ? same : !same
}

function trafficLabel(entry: TrafficEntry): string {
  const arrow = entry.direction === 'rx' ? 'app → board' : 'app ← board'
  return `${arrow} ${entry.command}${entry.note ? ` (${entry.note})` : ''}`
}

const clock = (atMs: number) => new Date(atMs).toISOString().slice(11, 23)

function printTraffic(entries: TrafficEntry[], sinceMs: number): void {
  const counts = new Map<string, number>()
  for (const entry of entries) {
    const label = trafficLabel(entry)
    counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  console.log(`${entries.length} frames in the last ${round(sinceMs / 1000, 1)} s`)
  for (const [label, count] of [...counts].sort((a, b) => b[1] - a[1]))
    console.log(`  ${String(count).padStart(5)}× ${label}`)
  const notable = entries.filter(
    (entry) =>
      entry.note || entry.command === 'LINK' || (counts.get(trafficLabel(entry)) ?? 0) <= 3,
  )
  if (!notable.length) return
  console.log('rare or noted frames:')
  for (const entry of notable)
    console.log(`  ${clock(entry.atMs)} ${trafficLabel(entry)} ${entry.bytes} B`)
}

function printCommands<C>(commands: Command<C>[], prefix = ''): void {
  const groups = [...new Set(commands.map((command) => command.group))]
  for (const group of groups) {
    console.log(`\n${prefix}${group}:`)
    for (const command of commands.filter((candidate) => candidate.group === group)) {
      const usage = [command.name, ...command.args.map((arg) => arg.hint)].join(' ')
      const aliases = command.aliases?.length ? ` (also ${command.aliases.join(', ')})` : ''
      console.log(`  ${usage.padEnd(34)} ${command.help}${aliases}`)
    }
  }
}

function printHelp(): void {
  console.log(USAGE)
  printCommands(BOARD_COMMANDS)
  printCommands(BATTERY_COMMANDS, 'battery ')
  printCommands(WORLD_COMMANDS, 'world ')
  console.log('\nscenarios (run by bare name):')
  for (const [name, description] of Object.entries(SCENARIOS))
    console.log(`  ${name.padEnd(34)} ${description}`)
}

async function waitFor(
  words: string[],
  timeout: string | undefined,
  stateVerb: string,
  fetchSummary: () => Promise<object>,
): Promise<number> {
  const conditions = words.map(parseCondition)
  if (!conditions.length) throw new Error('wait: give at least one condition')
  const timeoutMs = durationMs(timeout, 30_000)
  const startMs = Date.now()
  for (;;) {
    const state = await fetchSummary()
    for (const condition of conditions)
      if (lookup(state, condition.path) === undefined)
        throw new Error(`wait: no field "${condition.path}"; see bun run virtual:cli ${stateVerb}`)
    if (conditions.every((condition) => holds(lookup(state, condition.path), condition))) {
      console.log(`ok after ${round((Date.now() - startMs) / 1000, 1)} s`)
      return 0
    }
    if (Date.now() - startMs >= timeoutMs) {
      console.log(`timed out after ${round(timeoutMs / 1000, 1)} s; last state:`)
      console.log(JSON.stringify(state, null, 2))
      return 1
    }
    await Bun.sleep(POLL_MS)
  }
}

function printResults(results: CommandResult[]): number {
  for (const result of results)
    console.log(
      `${result.ok ? '✓' : '✗'} ${result.text}${result.message ? ` → ${result.message}` : ''}`,
    )
  return results.every((result) => result.ok) ? 0 : 1
}

const printBattery = (battery: HubBattery) =>
  console.log(
    `${battery.id.padEnd(28)} ${battery.powered ? 'on ' : 'off'} ${(battery.follow ?? 'own cells').padEnd(28)} ${battery.name}`,
  )

async function batteryVerb(words: string[], flags: Record<string, string>, call: Call) {
  const [verb, ...rest] = words
  const at = (id: string, path = '') => `/api/batteries/${encodeURIComponent(id)}${path}`
  const post = <T>(path: string, body: unknown) =>
    call<T>(path, { method: 'POST', body: JSON.stringify(body) })
  const selected = async (path: string) => {
    const id = flags.battery ?? (await call<HubBattery[]>('/api/batteries'))[0]?.id
    if (!id) throw new Error('the hub has no batteries; add one with virtual:cli battery add')
    return at(id, path)
  }
  switch (verb) {
    case undefined:
    case 'list':
      for (const battery of await call<HubBattery[]>('/api/batteries')) printBattery(battery)
      return 0
    case 'add':
      printBattery(
        await post<HubBattery>('/api/batteries', {
          name: rest.join(' ') || undefined,
          follow: flags.follow,
          cells: flags.cells == null ? undefined : Number(flags.cells),
        }),
      )
      return 0
    case 'rm':
      if (!rest[0]) throw new Error('battery rm: give a battery id')
      await call(at(rest[0]), { method: 'DELETE' })
      console.log(`removed ${rest[0]}`)
      return 0
    case 'power': {
      const [id, state] = rest
      if (!id || (state !== 'on' && state !== 'off')) throw new Error('battery power: <id> on|off')
      printBattery(await post<HubBattery>(at(id, '/power'), { on: state === 'on' }))
      return 0
    }
    case 'state': {
      const state = await call<BatteryState>(await selected('/state'))
      console.log(JSON.stringify({ ...state, requests: state.requests.slice(-5) }, null, 2))
      return 0
    }
    case 'wait':
      return waitFor(rest, flags.timeout, 'battery state', async () =>
        call<BatteryState>(await selected('/state')),
      )
    default:
      return printResults(
        (
          await post<{ results: CommandResult[] }>(await selected('/command'), {
            line: words.join(' '),
          })
        ).results,
      )
  }
}

async function worldVerb(words: string[], flags: Record<string, string>, call: Call) {
  const [verb, ...rest] = words
  switch (verb) {
    case undefined:
    case 'state':
      console.log(JSON.stringify(await call<WorldSnapshot>('/api/world'), null, 2))
      return 0
    case 'wait':
      return waitFor(rest, flags.timeout, 'world', () => call<WorldSnapshot>('/api/world'))
    default: {
      const { results, world } = await call<{ results: CommandResult[]; world: WorldSnapshot }>(
        '/api/world/command',
        {
          method: 'POST',
          body: JSON.stringify({ line: words.join(' ') }),
        },
      )
      const exitCode = printResults(results)
      const heading = world.headingDeg == null ? 'off' : `${world.headingDeg}°`
      console.log(
        `gps=${world.gpsMode} (±${world.accuracyM}m) pos=${world.latitude.toFixed(5)},${world.longitude.toFixed(5)} heading=${world.headingMode}(${heading})`,
      )
      return exitCode
    }
  }
}

async function main(): Promise<number> {
  const { flags, words } = parse(process.argv.slice(2))
  const base = (
    flags.url ??
    process.env.VIRTUAL_BOARD_URL ??
    `http://127.0.0.1:${flags.port ?? '7878'}`
  ).replace(/\/+$/, '')

  const call: Call = async <T>(path: string, init?: RequestInit): Promise<T> => {
    let response: Response
    try {
      response = await fetch(`${base}${path}`, init)
    } catch {
      throw new Error(`no virtual board at ${base}; start it with bun run virtual`)
    }
    if (response.status === 204) return undefined as T
    const text = await response.text()
    let body: unknown = null
    try {
      body = JSON.parse(text)
    } catch {
      if (response.ok) throw new Error(`${path} answered with no JSON`)
    }
    if (!response.ok) {
      const error = body != null && typeof body === 'object' && 'error' in body ? body.error : text
      throw new Error(`${path} answered ${response.status}: ${String(error)}`)
    }
    return body as T
  }
  let targetId: string | undefined = flags.board
  const boardPath = async (path: string) => {
    targetId ??= (await call<HubBoard[]>('/api/boards'))[0]?.id
    if (!targetId) throw new Error('the hub has no boards; add one with virtual:cli add')
    return `/api/boards/${encodeURIComponent(targetId)}${path}`
  }
  const fetchState = async () => call<VirtualBoardState>(await boardPath('/state'))
  const printBoard = (board: HubBoard) =>
    console.log(
      `${board.id.padEnd(28)} ${board.powered ? 'on ' : 'off'} ${board.topology.padEnd(14)} ${board.backend.padEnd(8)} ${board.firmware ?? DASH} · ${board.refloatVersion ?? DASH}  ${board.name}`,
    )

  const [verb, ...rest] = words
  switch (verb) {
    case 'list':
      for (const board of await call<HubBoard[]>('/api/boards')) printBoard(board)
      return 0
    case 'add': {
      const spec: BoardSpec = {
        name: rest.join(' ') || undefined,
        vesc: flags.vesc,
        refloat: flags.refloat,
        recording: flags.recording,
        topology: flags.topology,
      }
      printBoard(
        await call<HubBoard>('/api/boards', { method: 'POST', body: JSON.stringify(spec) }),
      )
      return 0
    }
    case 'rm': {
      if (!rest[0]) throw new Error('rm: give a board id')
      await call(`/api/boards/${encodeURIComponent(rest[0])}`, { method: 'DELETE' })
      console.log(`removed ${rest[0]}`)
      return 0
    }
    case 'power': {
      const [id, state] = rest
      if (!id || (state !== 'on' && state !== 'off')) throw new Error('power: <id> on|off')
      printBoard(
        await call<HubBoard>(`/api/boards/${encodeURIComponent(id)}/power`, {
          method: 'POST',
          body: JSON.stringify({ on: state === 'on' }),
        }),
      )
      return 0
    }
    case 'battery':
      return batteryVerb(rest, flags, call)
    case 'world':
      return worldVerb(rest, flags, call)
    case 'fw-list': {
      const catalog = await call<FirmwareCatalog>('/api/firmware')
      for (const [title, entries] of [
        ['VESC firmware', catalog.firmware],
        ['Refloat packages', catalog.packages],
      ] as const) {
        console.log(`${title}:`)
        for (const entry of entries)
          console.log(
            `  ${entry.id.padEnd(16)} ${entry.vendor.padEnd(10)} ${entry.ref.padEnd(14)} ${entry.builds.length ? `built ${entry.builds.map((build) => build.commit.slice(0, 8)).join(', ')}` : 'not built'}`,
          )
      }
      return 0
    }
    case undefined:
    case 'help':
    case '--help':
      printHelp()
      return 0
    case 'state':
      console.log(JSON.stringify(summary(await fetchState()), null, 2))
      return 0
    case 'wait': {
      return waitFor(rest, flags.timeout, 'state', async () => summary(await fetchState(), 'full'))
    }
    case 'traffic': {
      const sinceMs = durationMs(flags.since, 10_000)
      printTraffic(
        await call<TrafficEntry[]>(await boardPath(`/traffic?sinceMs=${Date.now() - sinceMs}`)),
        sinceMs,
      )
      return 0
    }
    case 'launch': {
      const target = rest[0]
      if (target !== 'android' && target !== 'ios') throw new Error('launch: android or ios')
      const { launched } = await call<{ launched: string[] }>(`/api/launch/${target}`, {
        method: 'POST',
      })
      console.log(`opened on ${launched.join(', ')}`)
      return 0
    }
    default: {
      const { results, state } = await call<{
        results: CommandResult[]
        state: VirtualBoardState
      }>(await boardPath('/command'), {
        method: 'POST',
        body: JSON.stringify({ line: words.join(' ') }),
      })
      const exitCode = printResults(results)
      console.log(statusLine(state))
      return exitCode
    }
  }
}

try {
  process.exitCode = await main()
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
