import { applicationId } from '../src/config/appVariant.ts'
import { adb, isAppRunning } from './lib/androidUiE2e.ts'
import { CONNECT_CASES, listConnectCases } from './lib/connectCases.ts'
import { listAdbDevices, pickDevice } from './lib/devices.ts'
import { hostOnlySessionIO, withE2eSession } from './lib/e2eSession.ts'
import { bootSimulator, listSimulators } from './lib/iosCapture.ts'
import { runBridgeCases, selectCases, type Platform } from './lib/smokeCore.ts'
import { waitForApp } from './phone-e2e.ts'

const ANDROID_PERMISSIONS = [
  'ACCESS_FINE_LOCATION',
  'ACCESS_COARSE_LOCATION',
  'BLUETOOTH_CONNECT',
  'BLUETOOTH_SCAN',
  'ACTIVITY_RECOGNITION',
  'POST_NOTIFICATIONS',
]

interface Args {
  platform: Platform
  device: string | null
  flows: string[]
  list: boolean
  help: boolean
}

function readArgs(argv: string[]): Args {
  const args: Args = {
    platform: 'android',
    device: null,
    flows: [],
    list: false,
    help: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    const next = () => {
      const value = argv[i + 1]
      if (!value || value.startsWith('-')) throw new Error(`Missing value for ${arg}`)
      i += 1
      return value
    }
    if (arg === '--platform') {
      const value = next()
      if (value !== 'android' && value !== 'ios') {
        throw new Error(`Unknown platform "${value}"; expected android or ios`)
      }
      args.platform = value
    } else if (arg === '--device') {
      args.device = next()
    } else if (arg === '--flow') {
      args.flows.push(next())
    } else if (arg.startsWith('--flow=')) {
      const value = arg.slice('--flow='.length)
      if (!value) throw new Error('Missing value for --flow')
      args.flows.push(value)
    } else if (arg === '--list') {
      args.list = true
    } else if (arg === '--help' || arg === '-h') {
      args.help = true
    } else {
      throw new Error(`Unknown argument: ${arg}`)
    }
  }
  return args
}

function printHelp(): void {
  console.log(`bun run scripts/connect-e2e.ts [options]

Connect lifecycle, Auto start, restore, notification, and map restart E2E suite.

Options:
  --platform android|ios   Target platform (default: android)
  --device <serial|name>   Android serial/name, or iOS Simulator UDID/name
  --flow <name>            Run only the named case (repeatable)
  --list                   List available cases for the selected platform
  -h, --help               Show this help
`)
}

async function ensureAndroidLaunched(serial: string, port: number): Promise<boolean> {
  if (await isAppRunning(serial, applicationId)) return true
  const window = new TextDecoder().decode(await adb(serial, 'shell', 'dumpsys', 'window'))
  if (!/mCurrentFocus=.*ResolverActivity/.test(window)) return false
  // intentional-suppression: Metro is not listening yet; waitForApp keeps polling until the deadline.
  const metroUp = await fetch(`http://127.0.0.1:${port}/status`, {
    signal: AbortSignal.timeout(1_000),
  })
    .then((response) => response.ok)
    .catch(() => false)
  if (!metroUp) return false
  const url = `exp+vescape://expo-development-client/?url=${encodeURIComponent(`http://127.0.0.1:${port}`)}`
  await adb(
    serial,
    'shell',
    `am start -W -a android.intent.action.VIEW -d '${url}' ${applicationId}`,
  )
  return true
}

async function grantAndroidPermissions(serial: string): Promise<void> {
  for (const permission of ANDROID_PERMISSIONS) {
    // intentional-suppression: best-effort permission grant before first install or on older API levels.
    await adb(
      serial,
      'shell',
      'pm',
      'grant',
      applicationId,
      `android.permission.${permission}`,
    ).catch(() => {})
  }
}

async function main(): Promise<void> {
  const args = readArgs(Bun.argv.slice(2))
  if (args.help) {
    printHelp()
    return
  }
  if (args.list) {
    for (const item of listConnectCases(args.platform)) {
      console.log(`${item.name.padEnd(24)} ${item.description}`)
    }
    return
  }

  const selected = selectCases(CONNECT_CASES, args.flows, args.platform)
  const simulator =
    args.platform === 'ios'
      ? await pickDevice({
          title: 'E2E iOS simulator',
          items: await listSimulators(),
          id: (item) => item.udid,
          label: (item) => item.name,
          aliases: (item) => [item.name],
          hint: (item) => item.state,
          requested: args.device,
          cacheKey: 'e2e-ios',
          emptyMessage: 'No available iOS simulator. Install one from Xcode.',
        })
      : null
  const serial = simulator
    ? (await bootSimulator(simulator)).udid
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

  await withE2eSession(
    async (session) => {
      const port = await session.port()
      console.log(`› Preparing ${args.platform} connect E2E (Metro :${port})…`)
      session.env.E2E_METRO_PORT = String(port)

      if (!simulator) {
        await grantAndroidPermissions(serial)
        await adb(serial, 'shell', 'am', 'force-stop', applicationId)
        await adb(serial, 'shell', 'input', 'keyevent', 'KEYCODE_HOME')
      }
      const setup = session.start([
        'bun',
        'run',
        args.platform,
        ...(simulator ? [] : ['--device']),
        serial,
        '--port',
        String(port),
      ])
      await waitForApp(
        port,
        setup,
        session.abort.signal,
        simulator ? undefined : () => ensureAndroidLaunched(serial, port),
      )
      if (!simulator) await grantAndroidPermissions(serial)
      console.log('› App connected. Running connect E2E cases…')
      const result = await runBridgeCases({
        label: 'e2e:connect',
        platform: args.platform,
        device: serial,
        metroPort: port,
        cases: selected,
      })
      if (result.failed > 0) {
        throw new Error(`Connect E2E failed (${result.failed}/${result.total})`)
      }
    },
    process.env,
    simulator ? hostOnlySessionIO : undefined,
  )
  console.log('Connect E2E passed.')
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
