import type { ConfigWriteMode } from './board.ts'
import type { Control, ScenarioName, VirtualBoardState } from './control.ts'
import { replayRefusal } from './control.ts'
import type { RideOverrides, RideSettings } from './ride.ts'
import { clamp } from './ride.ts'

export interface Arg {
  name: string
  hint: string
  values?: (state: VirtualBoardState) => string[]
}

export interface BoardContext {
  state: () => VirtualBoardState
  send: (control: Control) => void
}

export interface Command<C = BoardContext> {
  name: string
  aliases?: string[]
  group: string
  help: string
  args: Arg[]
  now?: (state: VirtualBoardState) => string
  run: (args: string[], ctx: C) => string | void
}

function sendMode(mode: 'live' | 'replay', ctx: BoardContext): void {
  const refusal = mode === 'replay' ? replayRefusal(ctx.state().board.backend) : null
  if (refusal) throw new Error(refusal)
  ctx.send({ type: 'mode', mode })
}

export interface CommandResult {
  text: string
  command: string | null
  ok: boolean
  message: string
}

export const WRITE_MODES: ConfigWriteMode[] = [
  'ack',
  'timeout',
  'ack-not-applied',
  'applied-ack-lost',
  'drop-link',
]

const OFF = ['off', 'none', 'clear', 'null', '-']

export function num(token: string | undefined, what: string): number {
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

export function onOff(token: string | undefined, what: string): boolean {
  const value = token?.toLowerCase()
  if (value === 'on' || value === 'yes' || value === 'in' || value === 'show' || value === 'true')
    return true
  if (value === 'off' || value === 'no' || value === 'out' || value === 'hide' || value === 'false')
    return false
  throw new Error(`${what}: expected on or off`)
}

const feet = (leftPad: boolean, rightPad: boolean): Control => ({
  type: 'input',
  input: { leftPad, rightPad },
})

const settingsCmd = (
  name: string,
  key: keyof RideSettings,
  group: string,
  help: string,
  hint: string,
  unit: string,
  min: number,
  max: number,
  aliases?: string[],
): Command => ({
  name,
  aliases,
  group,
  help,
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
  aliases?: string[],
): Command => ({
  name,
  aliases,
  group,
  help,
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

export const BOARD_COMMANDS: Command[] = [
  {
    name: 'ride',
    aliases: ['cruise', 'go'],
    group: 'ride',
    help: 'hold a speed (mounts you); W/S takes back control',
    args: [{ name: 'speed', hint: '<km/h> or off', values: () => ['off', '10', '20', '30'] }],
    now: (state) => (state.ride.cruiseKmh == null ? 'off' : `${state.ride.cruiseKmh} km/h`),
    run: (args, ctx) => {
      const target = nullable(args[0], 'ride')
      if (target == null) {
        ctx.send({ type: 'cruise', speedKmh: null })
        return 'cruise off'
      }
      const speedKmh = clamp(target, -30, 60)
      const { input } = ctx.state()
      if (!input.leftPad || !input.rightPad) ctx.send(feet(true, true))
      ctx.send({ type: 'cruise', speedKmh })
      return `cruising toward ${speedKmh} km/h`
    },
  },
  {
    name: 'stop',
    group: 'ride',
    help: 'cruise toward 0 and hold',
    args: [],
    run: (_args, ctx) => {
      ctx.send({ type: 'cruise', speedKmh: 0 })
      return 'braking to a stop'
    },
  },
  {
    name: 'mount',
    aliases: ['on', 'step'],
    group: 'ride',
    help: 'step on the board with both feet (Space in ride mode)',
    args: [],
    run: (_args, ctx) => ctx.send(feet(true, true)),
  },
  {
    name: 'dismount',
    aliases: ['off'],
    group: 'ride',
    help: 'stop cruising and step off the board',
    args: [],
    run: (_args, ctx) => {
      ctx.send({ type: 'cruise', speedKmh: null })
      ctx.send(feet(false, false))
    },
  },
  {
    name: 'lift',
    aliases: ['heel'],
    group: 'ride',
    help: 'lift a heel off its pad; "lift none" puts both feet down (Q/E in ride mode)',
    args: [{ name: 'heel', hint: 'which heel', values: () => ['left', 'right', 'both', 'none'] }],
    run: (args, ctx) => {
      const which = (args[0] ?? '').toLowerCase()
      if (!['left', 'right', 'both', 'none'].includes(which))
        throw new Error('lift: left, right, both or none')
      ctx.send(
        feet(!(which === 'left' || which === 'both'), !(which === 'right' || which === 'both')),
      )
    },
  },
  {
    name: 'reset',
    group: 'ride',
    help: 'stop, step off, cool down, default settings and faults (R)',
    args: [],
    run: (_args, ctx) => ctx.send({ type: 'scenario', name: 'reset' }),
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
      sendMode(mode, ctx)
    },
  },
  {
    name: 'replay',
    group: 'ride',
    help: 'shortcut for mode replay',
    args: [],
    run: (_args, ctx) => sendMode('replay', ctx),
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
    run: (args, ctx) => ctx.send({ type: 'soc', soc: clamp(num(args[0], 'soc'), 0, 100) / 100 }),
  },
  {
    name: 'charge',
    aliases: ['charger', 'plug'],
    group: 'power',
    help: 'plug a charger at N amps, or off to unplug',
    args: [{ name: 'amps', hint: '<A> or off', values: () => ['off', '2', '4', '8'] }],
    now: (state) => (state.settings.chargerA > 0 ? `${state.settings.chargerA} A` : 'unplugged'),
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
    run: (args, ctx) => {
      const index = nullable(args[0], 'cell')
      if (index == null) {
        ctx.send({ type: 'overrides', overrides: { weakCell: null, weakCellSagMv: 0 } })
        return 'all cells healthy'
      }
      const count = ctx.state().ride.cellVoltages.length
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
  settingsCmd('cells', 'cells', 'power', 'cells in series', '<10–30>', 's', 10, 30),
  settingsCmd('cap', 'capacityAh', 'power', 'pack capacity', '<Ah>', ' Ah', 2, 30, ['capacity']),
  settingsCmd('rider', 'riderKg', 'power', 'rider weight', '<kg>', ' kg', 40, 140, ['kg']),
  settingsCmd(
    'heat',
    'heatMultiplier',
    'thermal',
    'heating speed multiplier',
    '<×1–50>',
    '×',
    1,
    50,
  ),
  settingsCmd('ambient', 'ambientC', 'thermal', 'air temperature', '<°C>', ' °C', -10, 45, ['air']),
  overrideCmd(
    'ctrl',
    'mosfetTempOffsetC',
    'thermal',
    'add °C to the controller reading',
    '<+°C>',
    ' °C',
    false,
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
  ),
  {
    name: 'cool',
    aliases: ['cooldown'],
    group: 'thermal',
    help: 'drop controller and motor to ambient',
    args: [],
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
  ),
  overrideCmd('noise', 'imuNoiseDeg', 'terrain', 'IMU jitter on every sample', '<±°>', '°', false, [
    'imu',
  ]),
  overrideCmd('pitch', 'pitchDeg', 'terrain', 'pin pitch to a value', '<°> or off', '°', true),
  overrideCmd('roll', 'rollDeg', 'terrain', 'pin roll to a value', '<°> or off', '°', true),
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
      ctx.send({ type: 'faults', faults: { dropPercent: clamp(num(args[0], 'drop'), 0, 100) } })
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
      const name = args[0] as ScenarioName | undefined
      const { scenarios } = ctx.state()
      if (!name || !(name in scenarios)) {
        const known = Object.keys(scenarios).join(', ')
        throw new Error(`scenario: ${name ? `no preset "${name}"; ` : ''}pick ${known}`)
      }
      ctx.send({ type: 'scenario', name })
      return scenarios[name]
    },
  },
]

export function findCommand<C>(commands: Command<C>[], name: string): Command<C> | undefined {
  const lower = name.toLowerCase()
  return commands.find((command) => command.name === lower || command.aliases?.includes(lower))
}

export function runBoardLine<C extends BoardContext>(
  line: string,
  commands: Command<C>[],
  ctx: C,
): CommandResult[] {
  return runLine(line, commands, ctx, (head) =>
    head in ctx.state().scenarios ? findCommand(commands, 'scenario') : undefined,
  )
}

export function runLine<C>(
  line: string,
  commands: Command<C>[],
  ctx: C,
  byBareName: (head: string) => Command<C> | undefined = () => undefined,
): CommandResult[] {
  const results: CommandResult[] = []
  for (const segment of line.split(';')) {
    const text = segment.trim()
    if (!text) continue
    const [head, ...args] = text.split(/\s+/)
    const named = findCommand(commands, head)
    const command = named ?? byBareName(head)
    if (!command) {
      results.push({
        text,
        command: null,
        ok: false,
        message: `unknown command "${head}"; try help`,
      })
      continue
    }
    try {
      const message = command.run(named ? args : [head], ctx)
      results.push({ text, command: command.name, ok: true, message: message ?? '' })
    } catch (error) {
      results.push({
        text,
        command: command.name,
        ok: false,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }
  return results
}
