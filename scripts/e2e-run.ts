import { join } from 'path'
import { applicationId } from '../src/config/appVariant.ts'
import { CommandFailed } from './lib/captureDriver.ts'
import { listAdbDevices, pickDevice } from './lib/devices.ts'
import {
  flowSuiteDir,
  listSuiteFlows,
  parsePhoneSuite,
  resolvePhoneFlow,
  type PhoneSuite,
} from './lib/e2eFlows.ts'
import { maestroCommand } from './lib/maestro.ts'
import { maestroDebugDir, maestroLimits, runMaestro } from './lib/maestroRun.ts'

interface Args {
  platform: 'ios' | 'android'
  suite: PhoneSuite
  suiteExplicit: boolean
  flow: string | null
  device: string | null
}

function readArgs(argv: string[]): Args {
  const args: Args = {
    platform: 'android',
    suite: 'phone',
    suiteExplicit: false,
    flow: null,
    device: null,
  }

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--platform') {
      const platform = argv[++index]
      if (platform !== 'ios' && platform !== 'android')
        throw new Error('--platform requires android or ios')
      args.platform = platform
      continue
    }
    if (arg === '--suite') {
      args.suite = parsePhoneSuite(argv[++index])
      args.suiteExplicit = true
      continue
    }
    if (arg === '--device') {
      if (!argv[index + 1] || argv[index + 1].startsWith('-'))
        throw new Error('Missing value for --device')
      args.device = argv[++index]
      continue
    }
    if (arg === '--flow') {
      const value = argv[++index]
      if (!value) throw new Error('Missing value for --flow')
      args.flow = value
      continue
    }
    if (arg.startsWith('--flow=')) {
      args.flow = arg.slice('--flow='.length)
      continue
    }
    throw new Error(`Unknown argument: ${arg}`)
  }

  return args
}

async function runFlows(filePaths: string[], flowName?: string): Promise<void> {
  const debug = maestroDebugDir('e2e')
  await runMaestro(
    await maestroCommand(
      '--device',
      serial,
      'test',
      '--debug-output',
      debug,
      '-e',
      `APP_ID=${applicationId}`,
      ...(flowName ? ['-e', `E2E_FLOW=${flowName}`] : []),
      '-e',
      `METRO_PORT=${process.env.E2E_METRO_PORT ?? '8081'}`,
      ...filePaths,
    ),
    debug,
    maestroLimits(filePaths.length),
  ).catch((error: unknown) => {
    if (!(error instanceof CommandFailed)) throw error
    process.exit(error.code)
  })
}

let args: Args
try {
  args = readArgs(Bun.argv.slice(2))
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}

if (args.platform === 'ios' && !args.device)
  throw new Error('iOS reruns require --device <simulator UDID>')

const serial =
  args.platform === 'ios'
    ? args.device!
    : (
        await pickDevice({
          title: 'E2E phone',
          items: listAdbDevices().filter((item) => !item.isWatch),
          id: (item) => item.hardware,
          label: (item) => item.name,
          aliases: (item) => [item.serial, item.expoName],
          requested: args.device,
          cacheKey: 'e2e-phone',
          emptyMessage: 'No Android phone connected',
        })
      ).serial

if (args.flow) {
  let resolved: { suite: PhoneSuite; path: string }
  try {
    resolved = resolvePhoneFlow(args.flow, args.suite, args.suiteExplicit)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
  await runFlows([resolved.path], args.flow.replace(/\.yaml$/, ''))
} else {
  const dir = flowSuiteDir(args.suite)
  const flows = listSuiteFlows(args.suite)
  if (args.platform === 'ios') {
    await runFlows(flows.map((name) => join(dir, `${name}.yaml`)))
  } else {
    for (const name of flows) await runFlows([join(dir, `${name}.yaml`)], name)
  }
}
