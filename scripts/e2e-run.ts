import { readdirSync } from 'fs'
import { basename, join } from 'path'
import { applicationId } from '../src/config/appVariant.ts'
import { maestroCommand } from './lib/maestro.ts'
import { listAdbDevices, pickDevice } from './lib/devices.ts'

const ROOT = join(import.meta.dir, '..')
const FLOWS_DIR = join(ROOT, 'e2e', 'flows')
const UI_FLOWS_DIR = join(FLOWS_DIR, 'ui')
const LEGACY_ALL_FLOW = 'e2e'
const PHONE_FLOW_ORDER = [
  'setup-board',
  'connect-board',
  'edit-board-drawers',
  'history',
  'privacy-zones',
]

type Suite = 'phone' | 'ui'

type Args = {
  all: boolean
  suite: Suite
  suiteExplicit: boolean
  flow: string | null
  device: string | null
}

function readArgs(argv: string[]): Args {
  const args: Args = { all: false, suite: 'phone', suiteExplicit: false, flow: null, device: null }

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--all') {
      args.all = true
      continue
    }
    if (arg === '--suite') {
      const value = argv[index + 1]
      if (value !== 'phone' && value !== 'ui')
        throw new Error(`Unknown suite "${value ?? ''}". Choose phone or ui`)
      args.suite = value
      args.suiteExplicit = true
      index += 1
      continue
    }
    if (arg === '--device') {
      if (!argv[index + 1] || argv[index + 1].startsWith('-'))
        throw new Error('Missing value for --device')
      args.device = argv[++index]
      continue
    }
    if (arg === '--flow') {
      const value = argv[index + 1]
      if (!value) throw new Error('Missing value for --flow')
      args.flow = value
      index += 1
      continue
    }
    if (arg.startsWith('--flow=')) {
      args.flow = arg.slice('--flow='.length)
      continue
    }
    throw new Error(`Unknown argument: ${arg}`)
  }

  if (args.all && args.flow) throw new Error('Use --all or --flow, not both')
  return args
}

function listFlowsIn(dir: string, order: string[] = []): string[] {
  const found = readdirSync(dir)
    .filter((file) => file.endsWith('.yaml'))
    .filter((file) => !file.startsWith('_'))
    .map((file) => basename(file, '.yaml'))
    .filter((flow) => flow !== LEGACY_ALL_FLOW)
    .sort()
  if (order.length === 0) return found
  const rank = (name: string) => {
    const index = order.indexOf(name)
    return index === -1 ? order.length : index
  }
  return found.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
}

function suiteDir(suite: Suite): string {
  return suite === 'ui' ? UI_FLOWS_DIR : FLOWS_DIR
}

async function runFlow(dir: string, flow: string): Promise<void> {
  const proc = Bun.spawn(
    await maestroCommand(
      '--device',
      device.serial,
      'test',
      '-e',
      `APP_ID=${applicationId}`,
      '-e',
      `E2E_FLOW=${flow}`,
      '-e',
      `METRO_PORT=${process.env.E2E_METRO_PORT ?? '8081'}`,
      join(dir, `${flow}.yaml`),
    ),
    {
      cwd: ROOT,
      stdout: 'inherit',
      stderr: 'inherit',
      stdin: 'inherit',
    },
  )
  const code = await proc.exited
  if (code !== 0) process.exit(code)
}

let args: Args
try {
  args = readArgs(Bun.argv.slice(2))
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}

const device = await pickDevice({
  title: 'E2E phone',
  items: listAdbDevices().filter((device) => !device.isWatch),
  id: (device) => device.hardware,
  label: (device) => device.name,
  aliases: (device) => [device.serial, device.expoName],
  requested: args.device,
  cacheKey: 'e2e-phone',
  emptyMessage: 'No Android phone connected',
})

const phoneFlows = listFlowsIn(FLOWS_DIR, PHONE_FLOW_ORDER)
const uiFlows = listFlowsIn(UI_FLOWS_DIR)
const flows = args.suite === 'ui' ? uiFlows : phoneFlows
const flow = args.flow ?? 'all'

if (flow === 'all') {
  for (const name of flows) {
    await runFlow(suiteDir(args.suite), name)
  }
} else if (flows.includes(flow)) {
  await runFlow(suiteDir(args.suite), flow)
} else if (!args.suiteExplicit && uiFlows.includes(flow)) {
  await runFlow(UI_FLOWS_DIR, flow)
} else {
  const available = args.suiteExplicit ? flows : [...phoneFlows, ...uiFlows]
  console.error(`Unknown flow "${flow}". Available: ${available.join(', ')}`)
  process.exit(1)
}
