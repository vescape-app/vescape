import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'

import { DASH } from '../../../src/helpers/format.ts'
import type { TrafficEntry } from '../board.ts'
import {
  BOARD_COMMANDS,
  findCommand,
  onOff,
  runBoardLine,
  type BoardContext,
  type Command as BoardCommand,
} from '../commands.ts'
import { SCENARIOS, type ScenarioName, type VirtualBoardState } from '../control.ts'
import { RUN_STATE_NAMES, clamp } from '../ride.ts'
import { describeBackend } from './controls.tsx'
import { copyAppLink, isTyping, launchApp, type Send } from './session.ts'
import {
  METRICS,
  METRIC_KEYS,
  Spark,
  formatMetric,
  formatValue,
  metricTone,
  useHistory,
  valueTone,
} from './metrics.tsx'
import type { MetricKey, Sample } from './metrics.tsx'

type CardName = 'ride' | 'power' | 'thermal' | 'imu' | 'link' | 'hw' | 'cells'
const CARDS: CardName[] = ['ride', 'power', 'thermal', 'imu', 'link', 'hw', 'cells']

type Tone = 'ok' | 'err' | 'event' | 'diff' | 'warn' | 'bad' | 'dim'

type Entry = { id: number; atMs: number; repeat?: number } & (
  | { kind: 'cmd'; text: string }
  | { kind: 'note'; text: string; tone: Tone }
  | { kind: 'traffic'; entry: TrafficEntry }
  | { kind: 'fold'; counts: Record<string, number>; fromMs: number; toMs: number }
  | { kind: 'trace'; metrics: MetricKey[]; fromMs: number; toMs: number }
  | { kind: 'card'; card: CardName }
  | { kind: 'help' }
  | { kind: 'scenarios' }
)

type EntryInput = Entry extends infer E ? (E extends Entry ? Omit<E, 'id' | 'atMs'> : never) : never

type Ctx = BoardContext & {
  print: (entry: EntryInput) => void
  clear: () => void
  setFold: (on: boolean) => void
  setTraffic: (show: boolean) => void
  watch: (keys: MetricKey[], on: boolean) => void
}

type Command = BoardCommand<Ctx>

function metricArgs(args: string[], what: string, extra: string): MetricKey[] {
  if (args[0] === 'all') return METRIC_KEYS
  const keys = args.filter((key): key is MetricKey => key in METRICS)
  if (!keys.length) throw new Error(`${what}: ${METRIC_KEYS.join(', ')}, ${extra}`)
  return keys
}

const TRACES: Record<string, MetricKey[]> = {
  ride: ['speed', 'duty'],
  stop: ['speed'],
  soc: ['soc', 'volts'],
  charge: ['soc', 'battA', 'volts'],
  cell: ['cellmin', 'volts'],
  cells: ['volts'],
  cap: ['soc'],
  rider: ['battA'],
  heat: ['ctrl', 'motor'],
  ambient: ['ctrl', 'motor'],
  ctrl: ['ctrl'],
  motor: ['motor'],
  cool: ['ctrl', 'motor'],
  slope: ['speed', 'motorA'],
  bumps: ['pitch', 'roll'],
  noise: ['pitch', 'roll'],
  pitch: ['pitch'],
  roll: ['roll'],
}

const TRACE_MS = 30_000
const STREAM_LIMIT = 500
const FOLD_WINDOW_MS = 5000
const DEFAULT_WATCH: MetricKey[] = ['speed', 'duty', 'battA', 'ctrl', 'motor', 'soc']

const COMMANDS: Command[] = [
  {
    name: 'help',
    aliases: ['?'],
    group: 'console',
    help: 'list every command',
    args: [],
    run: (_args, ctx) => ctx.print({ kind: 'help' }),
  },
  ...BOARD_COMMANDS,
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
    args: [
      {
        name: 'metric',
        hint: 'metric, all or default',
        values: () => [...METRIC_KEYS, 'all', 'default'],
      },
    ],
    run: (args, ctx) => {
      if (args[0] === 'default') {
        ctx.watch(METRIC_KEYS, false)
        ctx.watch(DEFAULT_WATCH, true)
        return
      }
      ctx.watch(metricArgs(args, 'watch', 'all or default'), true)
    },
  },
  {
    name: 'unwatch',
    group: 'console',
    help: 'unpin metric sparklines',
    args: [{ name: 'metric', hint: 'metric or all', values: () => [...METRIC_KEYS, 'all'] }],
    run: (args, ctx) => ctx.watch(metricArgs(args, 'unwatch', 'or all'), false),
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
    name: 'fold',
    group: 'console',
    help: 'fold frames repeated within 5 s into one counting line',
    args: [{ name: 'state', hint: 'on or off', values: () => ['on', 'off'] }],
    run: (args, ctx) => ctx.setFold(onOff(args[0], 'fold')),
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
      else if (target === 'link') copyAppLink(ctx.state()).then(done, fail)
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

interface Suggestion {
  insert: string
  label: string
  detail: string
}

function withSuggestion(line: string, suggestion: Suggestion): string {
  const parts = line.split(';')
  const segment = parts.pop() ?? ''
  const lead = segment.match(/^\s*/)?.[0] ?? ''
  const tokens = segment.trimStart().split(/\s+/)
  tokens[tokens.length - 1] = suggestion.insert
  return [...parts, `${lead}${tokens.join(' ')}`].join(';')
}

function enterAction(
  line: string,
  suggestion: Suggestion | undefined,
  state: VirtualBoardState,
): { run: string } | { fill: string } {
  const tokens = (line.split(';').at(-1) ?? '').trimStart().split(/\s+/)
  const current = tokens.at(-1) ?? ''
  if (!suggestion || !current || /^[-+.\d]/.test(current)) return { run: line }
  if (tokens.length > 1) {
    const command = findCommand(COMMANDS, tokens[0])
    const arg = command?.args[Math.min(tokens.length - 2, command.args.length - 1)]
    const exact = arg
      ?.values?.(state)
      .some((value) => value.toLowerCase() === current.toLowerCase())
    return { run: exact ? line : withSuggestion(line, suggestion) }
  }
  if (findCommand(COMMANDS, current) || current in state.scenarios) return { run: line }
  const completed = withSuggestion(line, suggestion)
  return findCommand(COMMANDS, suggestion.insert)?.args.length
    ? { fill: `${completed} ` }
    : { run: completed }
}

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
  const command = findCommand(COMMANDS, tokens[0])
  if (!command) return { suggestions: [], hint: `unknown command "${tokens[0]}"` }
  const arg = command.args[Math.min(tokens.length - 2, command.args.length - 1)]
  if (!arg) return { suggestions: [], hint: `${command.name} takes no arguments` }
  const hint = `${command.name} ${arg.hint}: ${command.help}${command.now ? ` · now ${command.now(state)}` : ''}`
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
    for (const key of Object.keys(after) as (keyof typeof after)[]) {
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

function events(previous: VirtualBoardState, next: VirtualBoardState): [string, Tone][] {
  const out: [string, Tone][] = []
  const name = (state: number) => RUN_STATE_NAMES[state] ?? String(state)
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
  if (previous.ride.cruiseKmh !== next.ride.cruiseKmh)
    out.push([
      next.ride.cruiseKmh == null ? 'cruise off' : `cruise ${next.ride.cruiseKmh} km/h`,
      'dim',
    ])
  if (previous.board.powered !== next.board.powered)
    out.push([`power ${next.board.powered ? 'on' : 'off'}`, next.board.powered ? 'ok' : 'warn'])
  const backend = describeBackend(next.board.backend)
  if (describeBackend(previous.board.backend) !== backend)
    out.push([
      backend,
      next.board.backend.kind === 'emulated' && next.board.backend.state === 'crashed'
        ? 'bad'
        : 'event',
    ])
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

export function ConsolePanel(props: { state: VirtualBoardState; send: Send }) {
  const { state, send } = props
  const history = useHistory(state)
  const [entries, setEntries] = useState<Entry[]>([])
  const [fold, setFold] = useState(true)
  const [showTraffic, setShowTraffic] = useState(true)
  const [watches, setWatches] = useState<MetricKey[]>(DEFAULT_WATCH)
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
  const options = useRef({ fold, showTraffic })
  options.current = { fold, showTraffic }
  const lastSeen = useRef(new Map<string, number>())

  const append = useCallback((items: EntryInput[]) => {
    if (!items.length) return
    setEntries((current) => {
      const next = [...current]
      for (const item of items) {
        const atMs = Date.now()
        const tail = next.at(-1)
        if (item.kind === 'fold' && tail?.kind === 'fold') {
          const counts = { ...tail.counts }
          for (const [label, count] of Object.entries(item.counts))
            counts[label] = (counts[label] ?? 0) + count
          next[next.length - 1] = { ...tail, counts, toMs: item.toMs }
          continue
        }
        if (
          item.kind === 'note' &&
          tail?.kind === 'note' &&
          tail.text === item.text &&
          tail.tone === item.tone
        ) {
          next[next.length - 1] = { ...tail, atMs, repeat: (tail.repeat ?? 1) + 1 }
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
    const before = previous.current
    previous.current = state
    if (!before) return
    const items: EntryInput[] = []
    const diff = configDiff(before, state)
    if (diff.length) items.push({ kind: 'note', tone: 'diff', text: diff.join(' · ') })
    for (const [text, tone] of events(before, state)) items.push({ kind: 'note', tone, text })
    if (options.current.showTraffic) {
      for (const entry of newTraffic(before.board.traffic, state.board.traffic)) {
        const label = entry.note ? `${entry.command} ${entry.note}` : entry.command
        const key = `${entry.direction} ${label}`
        const seenAtMs = lastSeen.current.get(key)
        lastSeen.current.set(key, entry.atMs)
        const repeated = seenAtMs != null && entry.atMs - seenAtMs < FOLD_WINDOW_MS
        if (options.current.fold && repeated && entry.command !== 'LINK')
          items.push({ kind: 'fold', counts: { [label]: 1 }, fromMs: entry.atMs, toMs: entry.atMs })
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
      const results = runBoardLine(text, COMMANDS, {
        state: () => latest.current,
        send,
        print,
        clear: () => setEntries([]),
        setFold,
        setTraffic: setShowTraffic,
        watch,
      })
      for (const result of results) {
        print({ kind: 'cmd', text: result.text })
        if (!result.ok) print({ kind: 'note', tone: 'err', text: result.message })
        else if (result.message) print({ kind: 'note', tone: 'ok', text: result.message })
        const trace = result.ok && result.command ? TRACES[result.command] : undefined
        if (trace)
          print({
            kind: 'trace',
            metrics: trace,
            fromMs: Date.now() - 3000,
            toMs: Date.now() + TRACE_MS,
          })
      }
    },
    [print, send, watch],
  )

  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (event.target === input.current || document.activeElement === input.current) return
      if (isTyping(event.target)) return
      if (event.altKey || event.metaKey || event.ctrlKey) return
      if (event.key === '/' || event.key === 'Enter' || event.key === ':') {
        event.preventDefault()
        input.current?.focus()
      }
    }
    addEventListener('keydown', down)
    return () => removeEventListener('keydown', down)
  }, [])

  useLayoutEffect(() => {
    const element = stream.current
    if (element && stick.current) element.scrollTop = element.scrollHeight
  }, [entries])

  const completion = useMemo(
    () => (typing ? complete(line, state) : { suggestions: [], hint: null }),
    [line, state, typing],
  )
  const suggestions = completion.suggestions

  const accept = (suggestion: Suggestion) => {
    setLine(`${withSuggestion(line, suggestion)} `)
    setSelected(0)
  }

  const fill = useCallback((text: string) => {
    setLine(text)
    input.current?.focus()
  }, [])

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
      if (!line.trim()) {
        input.current?.blur()
        return
      }
      const action = enterAction(line, suggestions[selected], state)
      if ('fill' in action) {
        setLine(action.fill)
        setSelected(0)
        return
      }
      const text = action.run.trim()
      run(text)
      setPast((current) => [...current.filter((item) => item !== text), text].slice(-50))
      setPastIndex(null)
      setLine('')
      setSelected(0)
      if (!event.shiftKey) input.current?.blur()
    }
  }

  return (
    <div className="con-console">
      <WatchStrip
        state={state}
        history={history}
        watches={watches}
        onRemove={(key) => watch([key], false)}
      />
      <div
        className="con-stream"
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
            <StaticRow key={entry.id} entry={entry} onFill={fill} onRun={run} />
          ),
        )}
      </div>
      <div className="con-prompt-wrap">
        {typing && (suggestions.length || completion.hint) ? (
          <div className="con-suggest">
            {completion.hint ? <div className="con-hint">{completion.hint}</div> : null}
            {suggestions.map((suggestion, index) => (
              <div
                key={suggestion.insert}
                className={`con-option ${index === selected ? 'on' : ''}`}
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
        <label className={`con-prompt ${typing ? 'typing' : 'riding'}`}>
          <span className="con-mode">
            {typing
              ? 'TYPE'
              : state.ride.cruiseKmh != null
                ? `CRUISE ${state.ride.cruiseKmh}`
                : 'RIDE'}
          </span>
          <input
            ref={input}
            value={line}
            spellCheck={false}
            autoComplete="off"
            placeholder={
              typing
                ? 'command…  (Tab completes, Enter picks the highlighted item and runs, Shift+Enter keeps typing)'
                : 'riding: W/S/A/D, Space, Q/E, L, R · press / to type'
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
  return (
    <div className="con-watch">
      {props.watches.map((key) => (
        <div key={key} className={`con-tile ${metricTone(key, state)}`}>
          <button
            type="button"
            className="con-tile-x"
            title={`unwatch ${key}`}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => props.onRemove(key)}
          >
            ×
          </button>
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
    </div>
  )
}

const StaticRow = memo(function StaticRow(props: {
  entry: Entry
  onFill: (text: string) => void
  onRun: (text: string) => void
}) {
  const { entry } = props
  const time = <time>{clock(entry.atMs)}</time>
  switch (entry.kind) {
    case 'cmd':
      return (
        <div
          className="con-row cmd"
          onClick={() => props.onFill(entry.text)}
          title="click to edit again"
        >
          {time}
          <span>› {entry.text}</span>
        </div>
      )
    case 'note':
      return (
        <div className={`con-row ${entry.tone}`}>
          {time}
          <span>
            {entry.tone === 'diff'
              ? `Δ ${entry.text}`
              : entry.tone === 'err'
                ? `✗ ${entry.text}`
                : entry.text}
            {entry.repeat ? <em className="con-repeat"> ×{entry.repeat}</em> : null}
          </span>
        </div>
      )
    case 'traffic':
      return (
        <div
          className={`con-row traffic ${entry.entry.direction} ${entry.entry.note ? 'noted' : ''}`}
        >
          <time>{clock(entry.entry.atMs)}</time>
          <span>
            {entry.entry.direction === 'rx' ? '  app → board ' : '  app ← board '}
            <b>{entry.entry.command}</b> {entry.entry.bytes ? `${entry.entry.bytes} B` : ''}{' '}
            {entry.entry.note ? <em>{entry.entry.note}</em> : null}
          </span>
        </div>
      )
    case 'fold':
      return (
        <div className="con-row fold" title="repeated frames; fold off shows each one">
          {time}
          <span>
            ⟳ {((entry.toMs - entry.fromMs) / 1000).toFixed(1)} s of repeats ·{' '}
            {Object.entries(entry.counts)
              .map(([label, count]) => `${label} ×${count}`)
              .join(' · ')}
          </span>
        </div>
      )
    case 'help':
      return (
        <div className="con-block">
          {GROUPS.map((group) => (
            <div key={group} className="con-help-group">
              <h4>{group}</h4>
              {COMMANDS.filter((command) => command.group === group).map((command) => (
                <div
                  key={command.name}
                  className="con-help"
                  onClick={() => props.onFill(`${command.name} `)}
                >
                  <b>{command.name}</b>
                  <code>{command.args.map((arg) => arg.hint).join(' ')}</code>
                  <span>{command.help}</span>
                </div>
              ))}
            </div>
          ))}
          <div className="con-dim">
            Ride keys work whenever the prompt is not focused. Chain with ; e.g. scenario
            flaky-link; ride 25; trace speed
          </div>
        </div>
      )
    case 'scenarios':
      return (
        <div className="con-block">
          {(Object.entries(SCENARIOS) as [ScenarioName, string][]).map(([name, description]) => (
            <div key={name} className="con-help" onClick={() => props.onRun(name)}>
              <b>{name}</b>
              <span>{description}</span>
            </div>
          ))}
        </div>
      )
    case 'trace':
    case 'card':
      return null
  }
})

function LiveRow(props: { entry: Entry; state: VirtualBoardState; history: Sample[] }) {
  const { entry, state } = props
  if (entry.kind === 'trace') {
    if (Date.now() >= entry.toMs) return <FinishedTrace entry={entry} history={props.history} />
    return (
      <TraceRow
        entry={entry}
        history={props.history}
        value={(metric) => formatMetric(metric, state)}
        tone={(metric) => metricTone(metric, state)}
        footer={`${((entry.toMs - Date.now()) / 1000).toFixed(0)} s`}
      />
    )
  }
  if (entry.kind !== 'card') return null
  return (
    <div className="con-block">
      <h4>
        {entry.card} <small>live</small>
      </h4>
      <Card name={entry.card} state={state} />
    </div>
  )
}

type TraceEntry = Extract<Entry, { kind: 'trace' }>

const FinishedTrace = memo(function FinishedTrace(props: { entry: TraceEntry; history: Sample[] }) {
  const last = props.history.findLast((sample) => sample.atMs <= props.entry.toMs)
  const valueOf = (metric: MetricKey) => last?.values[METRIC_KEYS.indexOf(metric)] ?? 0
  return (
    <TraceRow
      entry={props.entry}
      history={props.history}
      value={(metric) => formatValue(metric, valueOf(metric))}
      tone={(metric) => valueTone(metric, valueOf(metric))}
      footer={`${TRACE_MS / 1000} s trace`}
    />
  )
})

function TraceRow(props: {
  entry: TraceEntry
  history: Sample[]
  value: (metric: MetricKey) => string
  tone: (metric: MetricKey) => string
  footer: string
}) {
  const { entry } = props
  return (
    <div className="con-row trace">
      <time>{clock(entry.atMs)}</time>
      <div className="con-traces">
        {entry.metrics.map((metric) => (
          <div key={metric} className={`con-trace ${props.tone(metric)}`}>
            <span>{METRICS[metric].label}</span>
            <Spark
              history={props.history}
              metric={metric}
              fromMs={entry.fromMs}
              toMs={entry.toMs}
              width={180}
              height={22}
            />
            <b>{props.value(metric)}</b>
          </div>
        ))}
        <small>{props.footer}</small>
      </div>
    </div>
  )
}

function KV(props: { rows: [string, string, string?][] }) {
  return (
    <dl className="con-kv">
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
            ['state', RUN_STATE_NAMES[ride.state] ?? String(ride.state)],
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
            ['position', `${state.world.latitude.toFixed(5)}, ${state.world.longitude.toFixed(5)}`],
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
            ['power', board.powered ? 'on' : 'off', board.powered ? '' : 'bad'],
            ['scanning', board.scanning ? 'yes' : 'no'],
          ]}
        />
      )
    case 'hw':
      return (
        <KV
          rows={[
            ['board', `${board.name} (${board.id})`],
            ['source', describeBackend(board.backend)],
            ['topology', board.topology],
            ['device', `${hardware.deviceName} (${hardware.deviceId})`],
            ['firmware', hardware.firmware ?? DASH],
            ['refloat', hardware.refloatVersion ?? DASH],
            ['transport', String(hardware.transport)],
            ['BMS in fixture', hardware.hasBms ? 'yes' : 'no'],
            [
              'poll interval',
              hardware.pollIntervalMs == null ? DASH : `${hardware.pollIntervalMs} ms`,
            ],
            ['app', board.attached ? (board.platform ?? 'attached') : 'not attached'],
            ['links', `${state.links.local}${state.links.lan ? ` · ${state.links.lan}` : ''}`],
          ]}
        />
      )
    case 'cells':
      return (
        <div className="con-cellcard">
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
