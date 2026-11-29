import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'

import type { ConfigWriteMode, TrafficEntry } from '../../board.ts'
import type { ScenarioName, VirtualBoardState } from '../../control.ts'
import type { RideOverrides, RideSettings } from '../../ride.ts'
import { STATE_NAMES, WRITE_MODES, useRideInput, useServer, useTrackCanvas } from '../app.tsx'
import type { RideControls, Send } from '../app.tsx'
import {
  METRICS,
  METRIC_KEYS,
  Spark,
  clamp,
  copyAppLink,
  formatMetric,
  isPoll,
  launchApp,
  metricTone,
  useHistory,
} from './opus-common.tsx'
import type { MetricKey, Sample } from './opus-common.tsx'

type CardName = 'ride' | 'power' | 'thermal' | 'imu' | 'link' | 'hw' | 'cells'
const CARDS: CardName[] = ['ride', 'power', 'thermal', 'imu', 'link', 'hw', 'cells']

type Tone = 'ok' | 'err' | 'event' | 'diff' | 'warn' | 'bad' | 'dim'

type Entry = { id: number; atMs: number } & (
  | { kind: 'cmd'; text: string }
  | { kind: 'note'; text: string; tone: Tone }
  | { kind: 'traffic'; entry: TrafficEntry }
  | { kind: 'polls'; count: number; fromMs: number; toMs: number }
  | { kind: 'trace'; metrics: MetricKey[]; fromMs: number; toMs: number }
  | { kind: 'card'; card: CardName }
  | { kind: 'help' }
  | { kind: 'scenarios' }
)

type EntryInput = Entry extends infer E ? (E extends Entry ? Omit<E, 'id' | 'atMs'> : never) : never

type Ctx = {
  state: VirtualBoardState
  send: Send
  controls: RideControls
  print: (entry: EntryInput) => void
  clear: () => void
  cruise: (kmh: number | null) => void
  setPolls: (show: boolean) => void
  setTraffic: (show: boolean) => void
  watch: (keys: MetricKey[], on: boolean) => void
}

type Arg = { name: string; values?: (state: VirtualBoardState) => string[]; hint: string }

type Command = {
  name: string
  aliases?: string[]
  group: string
  help: string
  args: Arg[]
  now?: (state: VirtualBoardState) => string
  trace?: MetricKey[]
  run: (args: string[], ctx: Ctx) => string | void
}

const OFF = ['off', 'none', 'clear', 'null', '-']
const TRACE_MS = 30_000
const STREAM_LIMIT = 500

function num(token: string | undefined, what: string): number {
  if (token == null || token === '') throw new Error(`${what}: value missing`)
  const cleaned = token
    .toLowerCase()
    .replace(/^[+×x]/, '')
    .replace(/(km\/?h|kmh|mv|ms|ah|kg|°c|°|c|a|b|bytes|%|x|×|s)$/, '')
  const value = Number(cleaned)
  if (!Number.isFinite(value)) throw new Error(`${what}: "${token}" is not a number`)
  return value
}

function nullable(token: string | undefined, what: string): number | null {
  if (token != null && OFF.includes(token.toLowerCase())) return null
  return num(token, what)
}

function onOff(token: string | undefined, what: string): boolean {
  const value = token?.toLowerCase()
  if (value === 'on' || value === 'yes' || value === 'in' || value === 'show' || value === 'true')
    return true
  if (value === 'off' || value === 'no' || value === 'out' || value === 'hide' || value === 'false')
    return false
  throw new Error(`${what}: expected on or off`)
}

const settingsCmd = (
  name: string,
  key: keyof RideSettings,
  group: string,
  help: string,
  hint: string,
  unit: string,
  min: number,
  max: number,
  trace?: MetricKey[],
  aliases?: string[],
): Command => ({
  name,
  aliases,
  group,
  help,
  trace,
  args: [{ name: 'value', hint }],
  now: (state) => `${state.settings[key]}${unit}`,
  run: (args, ctx) => {
    const value = clamp(num(args[0], name), min, max)
    ctx.send({ type: 'settings', settings: { [key]: value } })
  },
})

const overrideCmd = (
  name: string,
  key: keyof RideOverrides,
  group: string,
  help: string,
  hint: string,
  unit: string,
  allowNull: boolean,
  trace?: MetricKey[],
  aliases?: string[],
): Command => ({
  name,
  aliases,
  group,
  help,
  trace,
  args: [{ name: 'value', hint, values: allowNull ? () => ['off'] : undefined }],
  now: (state) => {
    const value = state.overrides[key]
    return value == null ? 'off' : `${value}${unit}`
  },
  run: (args, ctx) => {
    const value = allowNull ? nullable(args[0], name) : num(args[0], name)
    ctx.send({ type: 'overrides', overrides: { [key]: value } })
  },
})

const faultCmd = (
  name: string,
  key:
    | 'refuseConnects'
    | 'handshakeDelayMs'
    | 'latencyMs'
    | 'jitterMs'
    | 'corruptPercent'
    | 'fragmentBytes',
  help: string,
  hint: string,
  unit: string,
  max: number,
  aliases?: string[],
): Command => ({
  name,
  aliases,
  group: 'link',
  help,
  args: [{ name: 'value', hint, values: () => ['0'] }],
  now: (state) => `${state.board.faults[key]}${unit}`,
  run: (args, ctx) => {
    ctx.send({ type: 'faults', faults: { [key]: clamp(Math.round(num(args[0], name)), 0, max) } })
  },
})

const mounted = (state: VirtualBoardState) => state.input.leftPad || state.input.rightPad

const COMMANDS: Command[] = [
  {
    name: 'help',
    aliases: ['?'],
    group: 'console',
    help: 'list every command',
    args: [],
    run: (_args, ctx) => ctx.print({ kind: 'help' }),
  },
  {
    name: 'ride',
    aliases: ['cruise', 'go'],
    group: 'ride',
    help: 'hold a speed (mounts you); W/S takes back control',
    args: [{ name: 'speed', hint: '<km/h> or off', values: () => ['off', '10', '20', '30'] }],
    trace: ['speed', 'duty'],
    run: (args, ctx) => {
      const target = nullable(args[0], 'ride')
      if (target != null && !mounted(ctx.state)) ctx.controls.toggleMount()
      ctx.cruise(target == null ? null : clamp(target, -30, 60))
      return target == null ? 'cruise off' : `cruising toward ${target} km/h`
    },
  },
  {
    name: 'stop',
    group: 'ride',
    help: 'cruise toward 0 and release',
    args: [],
    trace: ['speed'],
    run: (_args, ctx) => {
      ctx.cruise(0)
      return 'braking to a stop'
    },
  },
  {
    name: 'mount',
    aliases: ['on', 'step'],
    group: 'ride',
    help: 'step on the board (Space in ride mode)',
    args: [],
    run: (_args, ctx) => {
      if (!mounted(ctx.state)) ctx.controls.toggleMount()
    },
  },
  {
    name: 'dismount',
    aliases: ['off'],
    group: 'ride',
    help: 'step off the board',
    args: [],
    run: (_args, ctx) => {
      ctx.cruise(null)
      if (mounted(ctx.state)) ctx.controls.toggleMount()
    },
  },
  {
    name: 'lift',
    aliases: ['heel'],
    group: 'ride',
    help: 'keep a heel lifted until "lift none" (Q/E in ride mode)',
    args: [{ name: 'heel', hint: 'which heel', values: () => ['left', 'right', 'both', 'none'] }],
    run: (args, ctx) => {
      const which = (args[0] ?? '').toLowerCase()
      if (!['left', 'right', 'both', 'none'].includes(which))
        throw new Error('lift: left, right, both or none')
      ctx.controls.hold('KeyQ', which === 'left' || which === 'both')
      ctx.controls.hold('KeyE', which === 'right' || which === 'both')
    },
  },
  {
    name: 'reset',
    group: 'ride',
    help: 'stop, cool down, default settings and faults (R)',
    args: [],
    run: (_args, ctx) => {
      ctx.cruise(null)
      ctx.controls.hold('KeyQ', false)
      ctx.controls.hold('KeyE', false)
      ctx.controls.reset()
    },
  },
  {
    name: 'mode',
    group: 'ride',
    help: 'live ride model or fixture replay',
    args: [{ name: 'mode', hint: 'live or replay', values: () => ['live', 'replay'] }],
    now: (state) => state.ride.mode,
    run: (args, ctx) => {
      const mode = args[0]?.toLowerCase()
      if (mode !== 'live' && mode !== 'replay') throw new Error('mode: live or replay')
      ctx.send({ type: 'mode', mode })
    },
  },
  {
    name: 'replay',
    group: 'ride',
    help: 'shortcut for mode replay',
    args: [],
    run: (_args, ctx) => ctx.send({ type: 'mode', mode: 'replay' }),
  },
  {
    name: 'live',
    group: 'ride',
    help: 'shortcut for mode live',
    args: [],
    run: (_args, ctx) => ctx.send({ type: 'mode', mode: 'live' }),
  },
  {
    name: 'soc',
    group: 'power',
    help: 'set state of charge',
    args: [{ name: 'percent', hint: '<0–100 %>', values: () => ['100', '50', '15', '5'] }],
    now: (state) => `${(state.ride.soc * 100).toFixed(1)}%`,
    trace: ['soc', 'volts'],
    run: (args, ctx) => ctx.send({ type: 'soc', soc: clamp(num(args[0], 'soc'), 0, 100) / 100 }),
  },
  {
    name: 'charge',
    aliases: ['charger', 'plug'],
    group: 'power',
    help: 'plug a charger at N amps, or off to unplug',
    args: [{ name: 'amps', hint: '<A> or off', values: () => ['off', '2', '4', '8'] }],
    now: (state) => (state.settings.chargerA > 0 ? `${state.settings.chargerA} A` : 'unplugged'),
    trace: ['soc', 'battA', 'volts'],
    run: (args, ctx) => {
      const amps = nullable(args[0], 'charge') ?? 0
      ctx.send({ type: 'settings', settings: { chargerA: clamp(amps, 0, 10) } })
    },
  },
  {
    name: 'unplug',
    group: 'power',
    help: 'unplug the charger',
    args: [],
    run: (_args, ctx) => ctx.send({ type: 'settings', settings: { chargerA: 0 } }),
  },
  {
    name: 'cell',
    aliases: ['weak'],
    group: 'power',
    help: 'make cell N sag by mV under load, e.g. cell 4 -150mv',
    args: [
      {
        name: 'index',
        hint: '<cell #> or off',
        values: (state) => ['off', ...state.ride.cellVoltages.map((_v, i) => String(i + 1))],
      },
      { name: 'sag', hint: '<mV sag>', values: () => ['-100mv', '-180mv', '-300mv'] },
    ],
    now: (state) =>
      state.overrides.weakCell == null
        ? 'none'
        : `#${state.overrides.weakCell + 1} −${state.overrides.weakCellSagMv} mV`,
    trace: ['cellmin', 'volts'],
    run: (args, ctx) => {
      const index = nullable(args[0], 'cell')
      if (index == null) {
        ctx.send({ type: 'overrides', overrides: { weakCell: null, weakCellSagMv: 0 } })
        return 'all cells healthy'
      }
      const count = ctx.state.ride.cellVoltages.length
      if (index < 1 || index > count) throw new Error(`cell: pick 1–${count}`)
      const sag = args[1] ? Math.abs(num(args[1], 'sag')) : 180
      ctx.send({
        type: 'overrides',
        overrides: { weakCell: Math.round(index) - 1, weakCellSagMv: sag },
      })
    },
  },
  {
    name: 'bms',
    group: 'power',
    help: 'BMS present on the bus',
    args: [{ name: 'state', hint: 'on or off', values: () => ['on', 'off'] }],
    now: (state) => (state.board.faults.bmsEnabled ? 'on' : 'off'),
    run: (args, ctx) => ctx.send({ type: 'faults', faults: { bmsEnabled: onOff(args[0], 'bms') } }),
  },
  settingsCmd('cells', 'cells', 'power', 'cells in series', '<10–30>', 's', 10, 30, ['volts']),
  settingsCmd(
    'cap',
    'capacityAh',
    'power',
    'pack capacity',
    '<Ah>',
    ' Ah',
    2,
    30,
    ['soc'],
    ['capacity'],
  ),
  settingsCmd(
    'rider',
    'riderKg',
    'power',
    'rider weight',
    '<kg>',
    ' kg',
    40,
    140,
    ['battA'],
    ['kg'],
  ),
  settingsCmd(
    'heat',
    'heatMultiplier',
    'thermal',
    'heating speed multiplier',
    '<×1–50>',
    '×',
    1,
    50,
    ['ctrl', 'motor'],
  ),
  settingsCmd(
    'ambient',
    'ambientC',
    'thermal',
    'air temperature',
    '<°C>',
    ' °C',
    -10,
    45,
    ['ctrl', 'motor'],
    ['air'],
  ),
  overrideCmd(
    'ctrl',
    'mosfetTempOffsetC',
    'thermal',
    'add °C to the controller reading',
    '<+°C>',
    ' °C',
    false,
    ['ctrl'],
    ['controller', 'mosfet'],
  ),
  overrideCmd(
    'motor',
    'motorTempOffsetC',
    'thermal',
    'add °C to the motor reading',
    '<+°C>',
    ' °C',
    false,
    ['motor'],
  ),
  {
    name: 'cool',
    aliases: ['cooldown'],
    group: 'thermal',
    help: 'drop controller and motor to ambient',
    args: [],
    trace: ['ctrl', 'motor'],
    run: (_args, ctx) => ctx.send({ type: 'cool-down' }),
  },
  settingsCmd(
    'slope',
    'slopePct',
    'terrain',
    'hill grade, negative is downhill',
    '<%>',
    '%',
    -20,
    20,
    ['speed', 'motorA'],
    ['hill'],
  ),
  overrideCmd(
    'bumps',
    'bumpsDeg',
    'terrain',
    'random pitch and roll bumps while riding',
    '<±°>',
    '°',
    false,
    ['pitch', 'roll'],
  ),
  overrideCmd(
    'noise',
    'imuNoiseDeg',
    'terrain',
    'IMU jitter on every sample',
    '<±°>',
    '°',
    false,
    ['pitch', 'roll'],
    ['imu'],
  ),
  overrideCmd('pitch', 'pitchDeg', 'terrain', 'pin pitch to a value', '<°> or off', '°', true, [
    'pitch',
  ]),
  overrideCmd('roll', 'rollDeg', 'terrain', 'pin roll to a value', '<°> or off', '°', true, [
    'roll',
  ]),
  overrideCmd(
    'fault',
    'faultCode',
    'terrain',
    'force a Refloat fault code',
    '<code> or off',
    '',
    true,
  ),
  {
    name: 'range',
    group: 'link',
    help: 'board in or out of radio range',
    args: [{ name: 'where', hint: 'in or out', values: () => ['in', 'out'] }],
    now: (state) => (state.board.faults.inRange ? 'in' : 'out'),
    run: (args, ctx) => ctx.send({ type: 'faults', faults: { inRange: onOff(args[0], 'range') } }),
  },
  {
    name: 'drop',
    group: 'link',
    help: 'drop the link now (L), or "drop 10%" to lose replies',
    args: [
      { name: 'percent', hint: '(none) or <% replies lost>', values: () => ['0%', '10%', '50%'] },
    ],
    now: (state) => `${state.board.faults.dropPercent}% lost`,
    run: (args, ctx) => {
      if (args[0] == null) {
        ctx.send({ type: 'drop-link' })
        return 'link dropped'
      }
      ctx.send({
        type: 'faults',
        faults: { dropPercent: clamp(num(args[0], 'drop'), 0, 100) },
      })
    },
  },
  faultCmd('refuse', 'refuseConnects', 'refuse the next N connects', '<N>', '', 20),
  faultCmd(
    'handshake',
    'handshakeDelayMs',
    'delay before the link is ready',
    '<ms>',
    ' ms',
    20000,
    ['shake'],
  ),
  faultCmd('latency', 'latencyMs', 'delay every reply', '<ms>', ' ms', 5000, ['lag']),
  faultCmd('jitter', 'jitterMs', 'random extra reply delay', '<ms>', ' ms', 5000),
  faultCmd('corrupt', 'corruptPercent', 'break the CRC of N% of replies', '<%>', '%', 100, ['crc']),
  faultCmd('frag', 'fragmentBytes', 'split replies into N-byte chunks', '<bytes>', ' B', 512, [
    'fragment',
  ]),
  {
    name: 'write',
    group: 'link',
    help: 'how the next config write is answered',
    args: [{ name: 'mode', hint: 'outcome', values: () => [...WRITE_MODES] }],
    now: (state) => state.board.faults.configWrite,
    run: (args, ctx) => {
      const mode = args[0] as ConfigWriteMode
      if (!WRITE_MODES.includes(mode)) throw new Error(`write: ${WRITE_MODES.join(', ')}`)
      ctx.send({ type: 'faults', faults: { configWrite: mode } })
    },
  },
  {
    name: 'scenario',
    aliases: ['sc', 'run'],
    group: 'scenario',
    help: 'apply a preset; bare names work too',
    args: [{ name: 'name', hint: 'preset', values: (state) => Object.keys(state.scenarios) }],
    run: (args, ctx) => {
      const name = args[0] as ScenarioName
      if (!(name in ctx.state.scenarios)) {
        ctx.print({ kind: 'scenarios' })
        throw new Error(args[0] ? `scenario: no preset "${args[0]}"` : 'scenario: pick one')
      }
      if (name === 'reset') ctx.cruise(null)
      ctx.send({ type: 'scenario', name })
      return ctx.state.scenarios[name]
    },
  },
  {
    name: 'scenarios',
    group: 'scenario',
    help: 'list presets',
    args: [],
    run: (_args, ctx) => ctx.print({ kind: 'scenarios' }),
  },
  {
    name: 'show',
    aliases: ['status'],
    group: 'console',
    help: 'print a live card into the stream',
    args: [{ name: 'card', hint: 'which card', values: () => [...CARDS, 'all'] }],
    run: (args, ctx) => {
      const card = (args[0] ?? 'all').toLowerCase()
      if (card === 'all') CARDS.forEach((name) => ctx.print({ kind: 'card', card: name }))
      else if ((CARDS as string[]).includes(card))
        ctx.print({ kind: 'card', card: card as CardName })
      else throw new Error(`show: ${CARDS.join(', ')} or all`)
    },
  },
  {
    name: 'watch',
    group: 'console',
    help: 'pin metric sparklines to the top strip',
    args: [{ name: 'metric', hint: 'metric', values: () => METRIC_KEYS }],
    run: (args, ctx) => {
      const keys = args.filter((key): key is MetricKey => key in METRICS)
      if (!keys.length) throw new Error(`watch: ${METRIC_KEYS.join(', ')}`)
      ctx.watch(keys, true)
    },
  },
  {
    name: 'unwatch',
    group: 'console',
    help: 'unpin metric sparklines',
    args: [{ name: 'metric', hint: 'metric or all', values: () => [...METRIC_KEYS, 'all'] }],
    run: (args, ctx) => ctx.watch(args[0] === 'all' ? METRIC_KEYS : (args as MetricKey[]), false),
  },
  {
    name: 'trace',
    group: 'console',
    help: 'print a 30 s live sparkline of metrics',
    args: [{ name: 'metric', hint: 'metric', values: () => METRIC_KEYS }],
    run: (args, ctx) => {
      const metrics = args.filter((key): key is MetricKey => key in METRICS)
      if (!metrics.length) throw new Error(`trace: ${METRIC_KEYS.join(', ')}`)
      ctx.print({ kind: 'trace', metrics, fromMs: Date.now(), toMs: Date.now() + TRACE_MS })
    },
  },
  {
    name: 'polls',
    group: 'console',
    help: 'show every ALLDATA/BMS poll or fold them into one line',
    args: [{ name: 'state', hint: 'show or hide', values: () => ['show', 'hide'] }],
    run: (args, ctx) => ctx.setPolls(onOff(args[0], 'polls')),
  },
  {
    name: 'traffic',
    group: 'console',
    help: 'mix the traffic log into the stream',
    args: [{ name: 'state', hint: 'on or off', values: () => ['on', 'off'] }],
    run: (args, ctx) => ctx.setTraffic(onOff(args[0], 'traffic')),
  },
  {
    name: 'connect',
    group: 'console',
    help: 'open the app on a device, or copy the app link',
    args: [{ name: 'target', hint: 'target', values: () => ['android', 'ios', 'link'] }],
    run: (args, ctx) => {
      const target = args[0]?.toLowerCase()
      const done = (message: string) => ctx.print({ kind: 'note', text: message, tone: 'ok' })
      const fail = (error: unknown) => ctx.print({ kind: 'note', text: String(error), tone: 'err' })
      if (target === 'android' || target === 'ios') launchApp(target).then(done, fail)
      else if (target === 'link') copyAppLink(ctx.state).then(done, fail)
      else throw new Error('connect: android, ios or link')
      return target === 'link' ? undefined : `launching on ${target}…`
    },
  },
  {
    name: 'clear',
    aliases: ['cls'],
    group: 'console',
    help: 'clear the stream',
    args: [],
    run: (_args, ctx) => ctx.clear(),
  },
]

const GROUPS = ['ride', 'power', 'thermal', 'terrain', 'link', 'scenario', 'console']

function findCommand(name: string): Command | undefined {
  const lower = name.toLowerCase()
  return COMMANDS.find((command) => command.name === lower || command.aliases?.includes(lower))
}

type Suggestion = { insert: string; label: string; detail: string }

function complete(
  line: string,
  state: VirtualBoardState,
): { suggestions: Suggestion[]; hint: string | null } {
  const segment = line.split(';').at(-1) ?? ''
  const tokens = segment.trimStart().split(/\s+/)
  const current = tokens.at(-1) ?? ''
  if (tokens.length <= 1) {
    if (!current) return { suggestions: [], hint: null }
    const lower = current.toLowerCase()
    const commands: Suggestion[] = COMMANDS.filter(
      (command) =>
        command.name.startsWith(lower) || command.aliases?.some((alias) => alias.startsWith(lower)),
    ).map((command) => ({
      insert: command.name,
      label: `${command.name} ${command.args.map((arg) => arg.hint).join(' ')}`,
      detail: command.now ? `${command.help} · now ${command.now(state)}` : command.help,
    }))
    const scenarios: Suggestion[] = Object.entries(state.scenarios)
      .filter(([name]) => name.includes(lower))
      .map(([name, description]) => ({
        insert: name,
        label: name,
        detail: `scenario · ${description}`,
      }))
    return { suggestions: [...commands, ...scenarios].slice(0, 9), hint: null }
  }
  const command = findCommand(tokens[0])
  if (!command) return { suggestions: [], hint: `unknown command "${tokens[0]}"` }
  const arg = command.args[Math.min(tokens.length - 2, command.args.length - 1)]
  if (!arg) return { suggestions: [], hint: `${command.name} takes no arguments` }
  const hint = `${command.name} ${arg.hint} — ${command.help}${command.now ? ` · now ${command.now(state)}` : ''}`
  const values = arg.values?.(state) ?? []
  const scenarioDetail = command.name === 'scenario' ? state.scenarios : null
  const suggestions = values
    .filter((value) => value.toLowerCase().startsWith(current.toLowerCase()) && value !== current)
    .map((value) => ({
      insert: value,
      label: value,
      detail: scenarioDetail ? (scenarioDetail[value as ScenarioName] ?? '') : arg.name,
    }))
  return { suggestions: suggestions.slice(0, 12), hint }
}

const FIELD_LABELS: Record<string, [string, string]> = {
  'settings.riderKg': ['rider', ' kg'],
  'settings.slopePct': ['slope', '%'],
  'settings.ambientC': ['ambient', ' °C'],
  'settings.heatMultiplier': ['heat ×', ''],
  'settings.capacityAh': ['capacity', ' Ah'],
  'settings.chargerA': ['charger', ' A'],
  'settings.cells': ['cells', 's'],
  'overrides.mosfetTempOffsetC': ['controller +', ' °C'],
  'overrides.motorTempOffsetC': ['motor +', ' °C'],
  'overrides.weakCell': ['weak cell #', ''],
  'overrides.weakCellSagMv': ['cell sag', ' mV'],
  'overrides.pitchDeg': ['fixed pitch', '°'],
  'overrides.rollDeg': ['fixed roll', '°'],
  'overrides.faultCode': ['fault code', ''],
  'overrides.bumpsDeg': ['bumps ±', '°'],
  'overrides.imuNoiseDeg': ['IMU noise ±', '°'],
  'faults.inRange': ['in range', ''],
  'faults.refuseConnects': ['refuse next', ''],
  'faults.handshakeDelayMs': ['handshake', ' ms'],
  'faults.latencyMs': ['latency', ' ms'],
  'faults.jitterMs': ['jitter', ' ms'],
  'faults.dropPercent': ['drop', '%'],
  'faults.corruptPercent': ['corrupt', '%'],
  'faults.fragmentBytes': ['fragment', ' B'],
  'faults.configWrite': ['next write', ''],
  'faults.bmsEnabled': ['BMS', ''],
}

function fieldValue(path: string, value: unknown): string {
  if (value == null) return 'off'
  if (path === 'overrides.weakCell') return String((value as number) + 1)
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  return `${String(value)}${FIELD_LABELS[path]?.[1] ?? ''}`
}

function configDiff(previous: VirtualBoardState, next: VirtualBoardState): string[] {
  const changes: string[] = []
  const sections = [
    ['settings', previous.settings, next.settings],
    ['overrides', previous.overrides, next.overrides],
    ['faults', previous.board.faults, next.board.faults],
  ] as const
  for (const [section, before, after] of sections) {
    for (const key of Object.keys(after) as Array<keyof typeof after>) {
      if (before[key] === after[key]) continue
      const path = `${section}.${String(key)}`
      const label = FIELD_LABELS[path]?.[0] ?? path
      changes.push(`${label} ${fieldValue(path, before[key])} → ${fieldValue(path, after[key])}`)
    }
  }
  return changes
}

function crossing(before: number, after: number, levels: number[], up: boolean): number | null {
  for (const level of levels)
    if (up ? before < level && after >= level : before > level && after <= level) return level
  return null
}

function events(previous: VirtualBoardState, next: VirtualBoardState): Array<[string, Tone]> {
  const out: Array<[string, Tone]> = []
  const name = (state: number) => STATE_NAMES[state] ?? String(state)
  if (previous.ride.state !== next.ride.state)
    out.push([
      `run state ${name(previous.ride.state)} → ${name(next.ride.state)}`,
      next.ride.state >= 6 || next.ride.state < 0
        ? 'bad'
        : next.ride.state === 2
          ? 'warn'
          : 'event',
    ])
  if (previous.ride.switchState !== next.ride.switchState)
    out.push([
      `footpads ${['off', 'half', 'full'][previous.ride.switchState]} → ${['off', 'half', 'full'][next.ride.switchState]}`,
      'dim',
    ])
  if (previous.board.link !== next.board.link)
    out.push([
      `link ${previous.board.link} → ${next.board.link}`,
      next.board.link === 'linked' ? 'ok' : next.board.link === 'idle' ? 'bad' : 'warn',
    ])
  if (previous.board.attached !== next.board.attached)
    out.push([
      next.board.attached ? `app attached (${next.board.platform ?? '?'})` : 'app detached',
      next.board.attached ? 'ok' : 'warn',
    ])
  if (previous.ride.mode !== next.ride.mode) out.push([`mode ${next.ride.mode}`, 'event'])
  if (previous.board.lightsBits !== next.board.lightsBits)
    out.push([`lights ${previous.board.lightsBits} → ${next.board.lightsBits}`, 'event'])
  if (previous.board.heldConfig.join() !== next.board.heldConfig.join())
    out.push([`held config [${next.board.heldConfig.join(', ')}]`, 'event'])
  const ctrl = crossing(previous.ride.mosfetTempC, next.ride.mosfetTempC, [75, 60], true)
  if (ctrl != null) out.push([`controller passed ${ctrl} °C`, ctrl >= 75 ? 'bad' : 'warn'])
  const motor = crossing(previous.ride.motorTempC, next.ride.motorTempC, [100, 80], true)
  if (motor != null) out.push([`motor passed ${motor} °C`, motor >= 100 ? 'bad' : 'warn'])
  const soc = crossing(previous.ride.soc * 100, next.ride.soc * 100, [10, 20], false)
  if (soc != null) out.push([`SoC fell below ${soc}%`, soc <= 10 ? 'bad' : 'warn'])
  const full = crossing(previous.ride.soc * 100, next.ride.soc * 100, [99.5], true)
  if (full != null) out.push(['pack full', 'ok'])
  return out
}

function trafficKey(entry: TrafficEntry): string {
  return `${entry.atMs}|${entry.direction}|${entry.command}|${entry.bytes}|${entry.note ?? ''}`
}

function newTraffic(previous: TrafficEntry[], next: TrafficEntry[]): TrafficEntry[] {
  const last = previous.at(-1)
  if (!last) return next.slice(-8)
  const key = trafficKey(last)
  for (let i = next.length - 1; i >= 0; i--)
    if (trafficKey(next[i]) === key) return next.slice(i + 1)
  return next
}

const clock = (atMs: number) =>
  new Date(atMs).toLocaleTimeString(undefined, { hour12: false }) +
  '.' +
  String(atMs % 1000)
    .padStart(3, '0')
    .slice(0, 1)

function useCruise(send: Send, state: VirtualBoardState | null) {
  const [target, setTarget] = useState<number | null>(null)
  const latest = useRef(state)
  latest.current = state
  useEffect(() => {
    if (target == null) return
    let integral = 0
    const timer = setInterval(() => {
      const speed = latest.current?.ride.speedKmh ?? 0
      const error = target - speed
      integral = clamp(integral + error * 0.05, -8, 8)
      const throttle = clamp(error * 0.12 + integral * 0.05, -1, 1)
      send({ type: 'input', input: { throttle: Math.round(throttle * 100) / 100 } })
    }, 50)
    return () => {
      clearInterval(timer)
      send({ type: 'input', input: { throttle: 0 } })
    }
  }, [target, send])
  return [target, setTarget] as const
}

const DEFAULT_WATCH: MetricKey[] = ['speed', 'duty', 'battA', 'ctrl', 'motor', 'soc']

export function ConsoleVariant() {
  const { state, online, send } = useServer()
  const controls = useRideInput(send, state)
  const history = useHistory(state)
  const [entries, setEntries] = useState<Entry[]>([])
  const [showPolls, setShowPolls] = useState(false)
  const [showTraffic, setShowTraffic] = useState(true)
  const [watches, setWatches] = useState<MetricKey[]>(DEFAULT_WATCH)
  const [cruise, setCruise] = useCruise(send, state)
  const [typing, setTyping] = useState(false)
  const [line, setLine] = useState('')
  const [selected, setSelected] = useState(0)
  const [past, setPast] = useState<string[]>([])
  const [pastIndex, setPastIndex] = useState<number | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const stream = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const nextId = useRef(1)
  const previous = useRef<VirtualBoardState | null>(null)
  const latest = useRef(state)
  latest.current = state
  const options = useRef({ showPolls, showTraffic })
  options.current = { showPolls, showTraffic }

  const append = useCallback((items: EntryInput[]) => {
    if (!items.length) return
    setEntries((current) => {
      const next = [...current]
      for (const item of items) {
        const atMs = Date.now()
        const tail = next.at(-1)
        if (item.kind === 'polls' && tail?.kind === 'polls') {
          next[next.length - 1] = { ...tail, count: tail.count + item.count, toMs: item.toMs }
          continue
        }
        next.push({ ...item, id: nextId.current++, atMs } as Entry)
      }
      return next.length > STREAM_LIMIT ? next.slice(-STREAM_LIMIT) : next
    })
  }, [])

  const print = useCallback((entry: EntryInput) => append([entry]), [append])

  useEffect(() => {
    print({
      kind: 'note',
      tone: 'dim',
      text: 'Ride with W/S/A/D, Space mounts. Press / or Enter to type a command, Esc to ride again. Tab completes. Try: ride 20 · heat 25 · drop 10% · cell 4 -150mv · flaky-link · show all',
    })
  }, [print])

  useEffect(() => {
    if (!state) return
    const before = previous.current
    previous.current = state
    if (!before) return
    const items: EntryInput[] = []
    const diff = configDiff(before, state)
    if (diff.length) items.push({ kind: 'note', tone: 'diff', text: diff.join(' · ') })
    for (const [text, tone] of events(before, state)) items.push({ kind: 'note', tone, text })
    if (options.current.showTraffic) {
      for (const entry of newTraffic(before.board.traffic, state.board.traffic)) {
        if (!options.current.showPolls && isPoll(entry.command) && !entry.note)
          items.push({ kind: 'polls', count: 1, fromMs: entry.atMs, toMs: entry.atMs })
        else items.push({ kind: 'traffic', entry })
      }
    }
    append(items)
  }, [state, append])

  const watch = useCallback((keys: MetricKey[], on: boolean) => {
    setWatches((current) =>
      on
        ? [...current, ...keys.filter((key) => !current.includes(key))]
        : current.filter((key) => !keys.includes(key)),
    )
  }, [])

  const run = useCallback(
    (text: string) => {
      const current = latest.current
      if (!current) return
      for (const segment of text.split(';')) {
        const trimmed = segment.trim()
        if (!trimmed) continue
        print({ kind: 'cmd', text: trimmed })
        const [head, ...args] = trimmed.split(/\s+/)
        const command =
          findCommand(head) ?? (head in current.scenarios ? findCommand('scenario') : undefined)
        const finalArgs = !findCommand(head) && head in current.scenarios ? [head] : args
        if (!command) {
          print({ kind: 'note', tone: 'err', text: `unknown command "${head}" — try help` })
          continue
        }
        try {
          const message = command.run(finalArgs, {
            state: current,
            send,
            controls,
            print,
            clear: () => setEntries([]),
            cruise: setCruise,
            setPolls: setShowPolls,
            setTraffic: setShowTraffic,
            watch,
          })
          if (message) print({ kind: 'note', tone: 'ok', text: message })
          if (command.trace)
            print({
              kind: 'trace',
              metrics: command.trace,
              fromMs: Date.now() - 3000,
              toMs: Date.now() + TRACE_MS,
            })
        } catch (error) {
          print({ kind: 'note', tone: 'err', text: (error as Error).message })
        }
      }
    },
    [controls, print, send, setCruise, watch],
  )

  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (event.target === input.current || document.activeElement === input.current) return
      if (event.altKey || event.metaKey || event.ctrlKey) return
      if (event.key === '/' || event.key === 'Enter' || event.key === ':') {
        event.preventDefault()
        input.current?.focus()
        return
      }
      if (
        ['KeyW', 'KeyS', 'ArrowUp', 'ArrowDown'].includes(event.code) &&
        !event.repeat &&
        cruise != null
      ) {
        setCruise(null)
        print({ kind: 'note', tone: 'dim', text: 'cruise off — you have the throttle' })
      }
    }
    addEventListener('keydown', down)
    return () => removeEventListener('keydown', down)
  }, [cruise, setCruise, print])

  useLayoutEffect(() => {
    const element = stream.current
    if (element && stick.current) element.scrollTop = element.scrollHeight
  })

  const completion = useMemo(
    () => (state && typing ? complete(line, state) : { suggestions: [], hint: null }),
    [line, state, typing],
  )
  const suggestions = completion.suggestions

  const accept = (suggestion: Suggestion) => {
    const parts = line.split(';')
    const segment = parts.pop() ?? ''
    const lead = segment.match(/^\s*/)?.[0] ?? ''
    const tokens = segment.trimStart().split(/\s+/)
    tokens[tokens.length - 1] = suggestion.insert
    setLine([...parts, `${lead}${tokens.join(' ')} `].join(';'))
    setSelected(0)
  }

  const fill = (text: string) => {
    setLine(text)
    input.current?.focus()
  }

  const onKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      input.current?.blur()
      return
    }
    if (event.key === 'Tab') {
      event.preventDefault()
      const suggestion = suggestions[selected] ?? suggestions[0]
      if (suggestion) accept(suggestion)
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const by = event.key === 'ArrowDown' ? 1 : -1
      if (suggestions.length && line.trim()) {
        setSelected((index) => (index + by + suggestions.length) % suggestions.length)
        return
      }
      if (!past.length) return
      const index =
        pastIndex == null
          ? by < 0
            ? past.length - 1
            : null
          : pastIndex + by >= past.length
            ? null
            : Math.max(0, pastIndex + by)
      setPastIndex(index)
      setLine(index == null ? '' : past[index])
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      const text = line.trim()
      if (!text) {
        input.current?.blur()
        return
      }
      run(text)
      setPast((current) => [...current.filter((item) => item !== text), text].slice(-50))
      setPastIndex(null)
      setLine('')
      setSelected(0)
      if (!event.shiftKey) input.current?.blur()
    }
  }

  if (!state) return <div className="opus-loading">vb › connecting to the virtual board…</div>
  const { ride, board, hardware } = state

  return (
    <div className="opus-console">
      <header className="opus-c-head">
        <b>vb›</b>
        <span className={online ? 'opus-ok' : 'opus-bad'}>● server {online ? 'up' : 'down'}</span>
        <span className={board.attached ? 'opus-ok' : 'opus-dim'}>
          ● {board.attached ? `app ${board.platform ?? ''} ${board.appBoardId ?? ''}` : 'no app'}
        </span>
        <span className="opus-dim">
          {hardware.deviceName} · fw {hardware.firmware ?? '—'} · refloat{' '}
          {hardware.refloatVersion ?? '—'} ·{' '}
          {hardware.transport === 'direct' ? 'direct' : `CAN ${hardware.transport}`}
        </span>
        <span className="opus-c-links">
          {(['android', 'ios', 'link'] as const).map((target) => (
            <button
              key={target}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => run(`connect ${target}`)}
            >
              connect {target}
            </button>
          ))}
        </span>
      </header>
      <WatchStrip
        state={state}
        history={history}
        watches={watches}
        onRemove={(key) => watch([key], false)}
      />
      <div
        className="opus-c-stream"
        ref={stream}
        onScroll={(event) => {
          const element = event.currentTarget
          stick.current = element.scrollTop + element.clientHeight >= element.scrollHeight - 40
        }}
      >
        {entries.map((entry) =>
          entry.kind === 'trace' || entry.kind === 'card' ? (
            <LiveRow key={entry.id} entry={entry} state={state} history={history} />
          ) : (
            <StaticRow
              key={entry.id}
              entry={entry}
              scenarios={state.scenarios}
              onFill={fill}
              onRun={run}
            />
          ),
        )}
      </div>
      <div className="opus-c-prompt-wrap">
        {typing && (suggestions.length || completion.hint) ? (
          <div className="opus-c-suggest">
            {completion.hint ? <div className="opus-c-hint">{completion.hint}</div> : null}
            {suggestions.map((suggestion, index) => (
              <div
                key={suggestion.insert}
                className={`opus-c-option ${index === selected ? 'on' : ''}`}
                onMouseDown={(event) => {
                  event.preventDefault()
                  accept(suggestion)
                }}
              >
                <b>{suggestion.label}</b>
                <span>{suggestion.detail}</span>
              </div>
            ))}
          </div>
        ) : null}
        <label className={`opus-c-prompt ${typing ? 'typing' : 'riding'}`}>
          <span className="opus-c-mode">{typing ? 'TYPE' : 'RIDE'}</span>
          <input
            ref={input}
            value={line}
            spellCheck={false}
            autoComplete="off"
            placeholder={
              typing
                ? 'command…  (Tab completes, Enter runs and returns to riding, Shift+Enter keeps typing)'
                : 'riding — W/S/A/D, Space, Q/E, L, R · press / to type'
            }
            onChange={(event) => {
              setLine(event.target.value)
              setSelected(0)
              setPastIndex(null)
            }}
            onFocus={() => setTyping(true)}
            onBlur={() => setTyping(false)}
            onKeyDown={onKey}
          />
        </label>
      </div>
      <StatusLine state={state} cruise={cruise} gamepad={controls.gamepad} />
    </div>
  )
}

function WatchStrip(props: {
  state: VirtualBoardState
  history: Sample[]
  watches: MetricKey[]
  onRemove: (key: MetricKey) => void
}) {
  const { state } = props
  const now = Date.now()
  const { canvas } = useTrackCanvas(state)
  const min = Math.min(...state.ride.cellVoltages)
  const max = Math.max(...state.ride.cellVoltages)
  return (
    <div className="opus-c-watch">
      <div className="opus-c-tile opus-c-scope">
        <canvas ref={canvas} />
        <div className="opus-c-scope-text">
          <b>{Math.abs(state.ride.speedKmh).toFixed(1)}</b> km/h ·{' '}
          {state.ride.headingDeg.toFixed(0)}°
        </div>
      </div>
      {props.watches.map((key) => (
        <div
          key={key}
          className={`opus-c-tile ${metricTone(key, state)}`}
          title="click to unwatch"
          onClick={() => props.onRemove(key)}
        >
          <span>{METRICS[key].label}</span>
          <b>{formatMetric(key, state)}</b>
          <Spark
            history={props.history}
            metric={key}
            fromMs={now - 30_000}
            toMs={now}
            width={120}
            height={26}
          />
        </div>
      ))}
      <div
        className="opus-c-tile opus-c-cells"
        title={state.ride.cellVoltages.map((v, i) => `#${i + 1} ${v.toFixed(3)} V`).join('\n')}
      >
        <span>cells Δ{((max - min) * 1000).toFixed(0)} mV</span>
        <div>
          {state.ride.cellVoltages.map((voltage, index) => (
            <i
              key={index}
              className={`${index === state.overrides.weakCell ? 'weak' : ''} ${voltage === min ? 'min' : ''}`}
              style={{ height: `${clamp(((voltage - 3) / 1.2) * 100, 4, 100)}%` }}
            />
          ))}
        </div>
        <small>
          {min.toFixed(3)}–{max.toFixed(3)} V
        </small>
      </div>
    </div>
  )
}

function StatusLine(props: {
  state: VirtualBoardState
  cruise: number | null
  gamepad: string | null
}) {
  const { ride, board, input, settings } = props.state
  const engaged = ride.state === 1 || ride.state === 2
  const pad = (on: boolean) => (on ? '■' : '□')
  return (
    <footer className="opus-c-status">
      <span className={engaged ? 'opus-ok' : ride.state >= 6 ? 'opus-bad' : 'opus-warn'}>
        {STATE_NAMES[ride.state] ?? ride.state}
      </span>
      <span>
        {ride.speedKmh.toFixed(1)} km/h · duty {ride.dutyPct}%
      </span>
      <span>
        P{ride.pitchDeg >= 0 ? '+' : ''}
        {ride.pitchDeg.toFixed(1)} R{ride.rollDeg >= 0 ? '+' : ''}
        {ride.rollDeg.toFixed(1)}
      </span>
      <span title="footpads left / right">
        pads {pad(input.leftPad)}
        {pad(input.rightPad)}
      </span>
      <span>
        {ride.motorCurrentA.toFixed(1)}A mot · {ride.batteryCurrentA.toFixed(1)}A bat
      </span>
      <span>
        {ride.batteryVoltageV.toFixed(1)}V {(ride.soc * 100).toFixed(1)}%
        {settings.chargerA > 0 ? ` ⚡${settings.chargerA}A` : ''}
      </span>
      <span>
        {ride.mosfetTempC.toFixed(0)}/{ride.motorTempC.toFixed(0)}°C
      </span>
      <span>{ride.odometerKm.toFixed(2)} km</span>
      <span
        className={
          board.link === 'linked' ? 'opus-ok' : board.link === 'idle' ? 'opus-bad' : 'opus-warn'
        }
      >
        link {board.link}
        {board.faults.inRange ? '' : ' (out of range)'}
      </span>
      <span>
        rx {board.counts.rx} tx {board.counts.tx} ✗{board.counts.dropped} ⚡{board.counts.corrupted}
      </span>
      <span>lights {board.lightsBits}</span>
      {ride.mode === 'replay' ? (
        <span className="opus-warn">
          replay {(ride.replayPositionMs / 1000).toFixed(0)}/
          {(ride.replayDurationMs / 1000).toFixed(0)}s
        </span>
      ) : null}
      {props.cruise != null ? <span className="opus-ok">cruise {props.cruise} km/h</span> : null}
      {props.gamepad ? <span className="opus-dim">🎮 {props.gamepad.slice(0, 24)}</span> : null}
    </footer>
  )
}

const StaticRow = memo(function StaticRow(props: {
  entry: Entry
  scenarios: VirtualBoardState['scenarios']
  onFill: (text: string) => void
  onRun: (text: string) => void
}) {
  const { entry } = props
  const time = <time>{clock(entry.atMs)}</time>
  switch (entry.kind) {
    case 'cmd':
      return (
        <div
          className="opus-c-row cmd"
          onClick={() => props.onFill(entry.text)}
          title="click to edit again"
        >
          {time}
          <span>› {entry.text}</span>
        </div>
      )
    case 'note':
      return (
        <div className={`opus-c-row ${entry.tone}`}>
          {time}
          <span>
            {entry.tone === 'diff'
              ? `Δ ${entry.text}`
              : entry.tone === 'err'
                ? `✗ ${entry.text}`
                : entry.text}
          </span>
        </div>
      )
    case 'traffic':
      return (
        <div
          className={`opus-c-row traffic ${entry.entry.direction} ${entry.entry.note ? 'noted' : ''}`}
        >
          <time>{clock(entry.entry.atMs)}</time>
          <span>
            {entry.entry.direction === 'rx' ? '  app → board ' : '  app ← board '}
            <b>{entry.entry.command}</b> {entry.entry.bytes ? `${entry.entry.bytes} B` : ''}{' '}
            {entry.entry.note ? <em>{entry.entry.note}</em> : null}
          </span>
        </div>
      )
    case 'polls':
      return (
        <div
          className="opus-c-row polls"
          onClick={() => props.onRun('polls show')}
          title="click to show every poll"
        >
          {time}
          <span>
            ⟳ {entry.count} polls folded ({((entry.toMs - entry.fromMs) / 1000).toFixed(1)} s)
          </span>
        </div>
      )
    case 'help':
      return (
        <div className="opus-c-block">
          {GROUPS.map((group) => (
            <div key={group} className="opus-c-help-group">
              <h4>{group}</h4>
              {COMMANDS.filter((command) => command.group === group).map((command) => (
                <div
                  key={command.name}
                  className="opus-c-help"
                  onClick={() => props.onFill(`${command.name} `)}
                >
                  <b>{command.name}</b>
                  <code>{command.args.map((arg) => arg.hint).join(' ')}</code>
                  <span>{command.help}</span>
                </div>
              ))}
            </div>
          ))}
          <div className="opus-dim">
            Ride keys work whenever the prompt is not focused. Chain with ; — e.g. scenario
            flaky-link; ride 25; trace speed
          </div>
        </div>
      )
    case 'scenarios':
      return (
        <div className="opus-c-block">
          {(Object.entries(props.scenarios) as Array<[ScenarioName, string]>).map(
            ([name, description]) => (
              <div key={name} className="opus-c-help" onClick={() => props.onRun(name)}>
                <b>{name}</b>
                <span>{description}</span>
              </div>
            ),
          )}
        </div>
      )
    default:
      return null
  }
})

function LiveRow(props: { entry: Entry; state: VirtualBoardState; history: Sample[] }) {
  const { entry, state } = props
  if (entry.kind === 'trace') {
    const toMs = Math.min(Date.now(), entry.toMs)
    const done = Date.now() >= entry.toMs
    return (
      <div className="opus-c-row trace">
        <time>{clock(entry.atMs)}</time>
        <div className="opus-c-traces">
          {entry.metrics.map((metric) => (
            <div key={metric} className={`opus-c-trace ${metricTone(metric, state)}`}>
              <span>{METRICS[metric].label}</span>
              <Spark
                history={props.history}
                metric={metric}
                fromMs={entry.fromMs}
                toMs={entry.toMs}
                width={180}
                height={22}
              />
              <b>
                {done
                  ? `${(props.history.find((s) => s.atMs >= toMs)?.values[METRIC_KEYS.indexOf(metric)] ?? 0).toFixed(METRICS[metric].digits)} ${METRICS[metric].unit}`
                  : formatMetric(metric, state)}
              </b>
            </div>
          ))}
          <small>
            {done ? '30 s trace' : `${((entry.toMs - Date.now()) / 1000).toFixed(0)} s`}
          </small>
        </div>
      </div>
    )
  }
  if (entry.kind !== 'card') return null
  return (
    <div className="opus-c-block opus-c-card">
      <h4>
        {entry.card} <small>live</small>
      </h4>
      <Card name={entry.card} state={state} />
    </div>
  )
}

function KV(props: { rows: Array<[string, string, string?]> }) {
  return (
    <dl className="opus-c-kv">
      {props.rows.map(([key, value, tone]) => (
        <div key={key} className={tone ?? ''}>
          <dt>{key}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function Card({ name, state }: { name: CardName; state: VirtualBoardState }) {
  const { ride, settings, overrides, board, hardware, input } = state
  const f = board.faults
  switch (name) {
    case 'ride':
      return (
        <KV
          rows={[
            ['state', STATE_NAMES[ride.state] ?? String(ride.state)],
            ['mode', ride.mode],
            ['speed', `${ride.speedKmh.toFixed(1)} km/h`],
            ['duty', `${ride.dutyPct}%`, metricTone('duty', state)],
            ['pitch', `${ride.pitchDeg.toFixed(1)}°`, metricTone('pitch', state)],
            ['roll', `${ride.rollDeg.toFixed(1)}°`, metricTone('roll', state)],
            [
              'footpads',
              `${['off', 'half', 'full'][ride.switchState]} (L ${input.leftPad ? 'down' : 'up'}, R ${input.rightPad ? 'down' : 'up'})`,
            ],
            ['heading', `${ride.headingDeg.toFixed(0)}°`],
            ['odometer', `${ride.odometerKm.toFixed(3)} km`],
            ['position', `${ride.latitude.toFixed(5)}, ${ride.longitude.toFixed(5)}`],
          ]}
        />
      )
    case 'power':
      return (
        <KV
          rows={[
            ['voltage', `${ride.batteryVoltageV.toFixed(2)} V`],
            ['SoC', `${(ride.soc * 100).toFixed(1)}%`, metricTone('soc', state)],
            ['motor current', `${ride.motorCurrentA.toFixed(1)} A`],
            ['battery current', `${ride.batteryCurrentA.toFixed(1)} A`],
            ['charger', settings.chargerA > 0 ? `${settings.chargerA} A` : 'unplugged'],
            ['pack', `${settings.cells}s · ${settings.capacityAh} Ah`],
            [
              'weak cell',
              overrides.weakCell == null
                ? 'none'
                : `#${overrides.weakCell + 1} −${overrides.weakCellSagMv} mV`,
            ],
            ['BMS', f.bmsEnabled ? 'present' : 'absent'],
            ['rider', `${settings.riderKg} kg`],
          ]}
        />
      )
    case 'thermal':
      return (
        <KV
          rows={[
            [
              'controller',
              `${ride.mosfetTempC.toFixed(1)} °C (+${overrides.mosfetTempOffsetC})`,
              metricTone('ctrl', state),
            ],
            [
              'motor',
              `${ride.motorTempC.toFixed(1)} °C (+${overrides.motorTempOffsetC})`,
              metricTone('motor', state),
            ],
            ['ambient', `${settings.ambientC} °C`],
            ['heat ×', String(settings.heatMultiplier)],
          ]}
        />
      )
    case 'imu':
      return (
        <KV
          rows={[
            ['slope', `${settings.slopePct}%`],
            ['bumps', `±${overrides.bumpsDeg}°`],
            ['IMU noise', `±${overrides.imuNoiseDeg}°`],
            ['fixed pitch', overrides.pitchDeg == null ? 'off' : `${overrides.pitchDeg}°`],
            ['fixed roll', overrides.rollDeg == null ? 'off' : `${overrides.rollDeg}°`],
            ['fault code', overrides.faultCode == null ? 'off' : String(overrides.faultCode)],
          ]}
        />
      )
    case 'link':
      return (
        <KV
          rows={[
            ['link', board.link, board.link === 'linked' ? '' : 'warn'],
            ['in range', f.inRange ? 'yes' : 'no', f.inRange ? '' : 'bad'],
            ['refuse next', String(f.refuseConnects)],
            ['handshake', `${f.handshakeDelayMs} ms`],
            ['latency / jitter', `${f.latencyMs} / ${f.jitterMs} ms`],
            ['drop / corrupt', `${f.dropPercent}% / ${f.corruptPercent}%`],
            ['fragment', f.fragmentBytes ? `${f.fragmentBytes} B` : 'off'],
            ['next write', f.configWrite],
            [
              'counts',
              `rx ${board.counts.rx} · tx ${board.counts.tx} · dropped ${board.counts.dropped} · corrupted ${board.counts.corrupted}`,
            ],
            ['lights bits', String(board.lightsBits)],
            ['held config', `[${board.heldConfig.join(', ')}]`],
            ['scanning', board.scanning ? 'yes' : 'no'],
          ]}
        />
      )
    case 'hw':
      return (
        <KV
          rows={[
            ['recording', state.recording],
            ['device', `${hardware.deviceName} (${hardware.deviceId})`],
            ['firmware', hardware.firmware ?? '—'],
            ['refloat', hardware.refloatVersion ?? '—'],
            ['transport', String(hardware.transport)],
            ['BMS in fixture', hardware.hasBms ? 'yes' : 'no'],
            [
              'poll interval',
              hardware.pollIntervalMs == null ? '—' : `${hardware.pollIntervalMs} ms`,
            ],
            [
              'app',
              board.attached
                ? `${board.platform ?? '?'} · board ${board.appBoardId ?? '?'}`
                : 'not attached',
            ],
            ['links', `${state.links.local}${state.links.lan ? ` · ${state.links.lan}` : ''}`],
          ]}
        />
      )
    case 'cells':
      return (
        <div className="opus-c-cellcard">
          {ride.cellVoltages.map((voltage, index) => (
            <div key={index} className={index === overrides.weakCell ? 'weak' : ''}>
              <i style={{ height: `${clamp(((voltage - 3) / 1.2) * 100, 4, 100)}%` }} />
              <small>{index + 1}</small>
              <b>{voltage.toFixed(3)}</b>
            </div>
          ))}
        </div>
      )
  }
}
