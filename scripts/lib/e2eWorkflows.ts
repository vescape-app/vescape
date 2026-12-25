export const WORKFLOWS = [
  {
    id: 'core',
    label: 'Core bridge',
    hint: 'native bridge, reconnect, recording, alerts, warnings, remote tilt, replay',
  },
  {
    id: 'smoke',
    label: 'Native smoke',
    hint: 'recording replay, alerts, sound packs, history, profile',
  },
  {
    id: 'phone',
    label: 'Phone flows',
    hint: 'virtual board setup, connect, edit, history, privacy zones',
  },
  {
    id: 'ui',
    label: 'UI components',
    hint: 'component showcase, edge drawer, tune editor',
  },
  {
    id: 'connect',
    label: 'Connect lifecycle',
    hint: 'launch, stop, restore, notification, Auto start and map restart',
  },
  {
    id: 'watch',
    label: 'Watch telemetry',
    hint: 'phone replay → Data Layer → changing wrist readouts',
  },
  {
    id: 'public-ride',
    label: 'Public Ride',
    hint: 'real local relay → phone sharing, rider signals and hazards, live watch roster',
  },
  {
    id: 'sync',
    label: 'Cloud Sync',
    hint: 'local vescape-server + Postgres → entities, telemetry, Wi-Fi gating, deletes, restore',
  },
] as const
export type Workflow = (typeof WORKFLOWS)[number]['id']
export interface E2eArgs {
  platform: 'android' | 'ios'
  suite: Workflow | 'all' | null
  device: string | null
  watch: string | null
  flow: string | null
  help: boolean
  list: boolean
}

export function readE2eArgs(argv: string[]): E2eArgs {
  const args: E2eArgs = {
    platform: 'android',
    suite: null,
    device: null,
    watch: null,
    flow: null,
    help: false,
    list: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const value = () => {
      const next = argv[++i]
      if (!next || next.startsWith('-')) throw new Error(`Missing value for ${arg}`)
      return next
    }
    if (arg === '--suite' || arg === '--all') {
      if (args.suite) throw new Error('Choose one --suite or --all')
      const suite = arg === '--all' ? 'all' : value()
      if (suite !== 'all' && !WORKFLOWS.some((item) => item.id === suite))
        throw new Error(
          `Unknown suite "${suite}". Choose all, ${WORKFLOWS.map((item) => item.id).join(', ')}`,
        )
      args.suite = suite as E2eArgs['suite']
    } else if (arg === '--platform') {
      const platform = value()
      if (platform !== 'ios' && platform !== 'android')
        throw new Error('--platform requires android or ios')
      args.platform = platform
    } else if (arg === '--device') args.device = value()
    else if (arg === '--watch') args.watch = value()
    else if (arg === '--flow') args.flow = value()
    else if (arg.startsWith('--flow=')) {
      args.flow = arg.slice(7)
      if (!args.flow) throw new Error('Missing value for --flow')
    } else if (arg === '--help' || arg === '-h') args.help = true
    else if (arg === '--list') args.list = true
    else throw new Error(`Unknown argument: ${arg}. Run bun run e2e --help`)
  }
  if (args.flow) {
    args.suite ??= 'phone'
    if (
      args.suite !== 'core' &&
      args.suite !== 'phone' &&
      args.suite !== 'ui' &&
      args.suite !== 'smoke' &&
      args.suite !== 'connect'
    )
      throw new Error(
        '--flow requires --suite core, --suite phone, --suite ui, --suite smoke, or --suite connect',
      )
  }
  return args
}

export function workflowPlan(
  suite: Workflow | 'all',
  platform: 'android' | 'ios' = 'android',
): Workflow[] {
  if (platform === 'ios') {
    if (suite === 'all') return ['core', 'phone', 'connect']
    if (suite === 'core' || suite === 'phone' || suite === 'connect') return [suite]
    throw new Error('iOS E2E supports the core, phone, and connect suites on an iOS simulator')
  }
  return suite === 'all' ? WORKFLOWS.map((item) => item.id) : [suite]
}

export function workflowCommand(
  suite: Workflow,
  phone: { serial: string; name: string },
  flow: string | null,
): string[] {
  const script = {
    core: 'scripts/core-e2e.ts',
    smoke: 'e2e:smoke',
    phone: 'scripts/phone-e2e.ts',
    ui: 'scripts/phone-e2e.ts',
    connect: 'scripts/connect-e2e.ts',
    watch: 'e2e:watch',
    'public-ride': 'e2e:public-ride',
    sync: 'e2e:sync',
  }[suite]
  return [
    'bun',
    'run',
    script,
    ...(suite === 'ui' ? ['--suite', 'ui'] : []),
    '--device',
    suite === 'watch' || suite === 'public-ride' ? phone.name : phone.serial,
    ...(flow ? ['--flow', flow] : []),
  ]
}

export function iosWorkflowCommand(
  suite: 'core' | 'phone' | 'connect',
  device: string | null,
  flow: string | null,
): string[] {
  const script = {
    core: 'scripts/core-e2e.ts',
    phone: 'scripts/phone-e2e.ts',
    connect: 'scripts/connect-e2e.ts',
  }[suite]
  return [
    'bun',
    'run',
    script,
    '--platform',
    'ios',
    ...(device ? ['--device', device] : []),
    ...(flow ? ['--flow', flow] : []),
  ]
}

export async function runWorkflowPlan(
  plan: Workflow[],
  run: (suite: Workflow) => Promise<void>,
  report: (suite: Workflow, status: 'passed' | 'failed' | 'not run') => void,
  signal: AbortSignal,
): Promise<void> {
  const failures: string[] = []
  for (const suite of plan) {
    if (signal.aborted) {
      report(suite, 'not run')
      continue
    }
    try {
      await run(suite)
      report(suite, 'passed')
    } catch (error) {
      report(suite, 'failed')
      failures.push(`${suite}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  signal.throwIfAborted()
  if (failures.length) throw new Error(`E2E suites failed\n${failures.join('\n')}`)
}
