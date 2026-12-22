import { applicationId } from '../src/config/appVariant.ts'
import { adb, isAppRunning } from './lib/androidUiE2e.ts'
import { FIXTURE_ZIP } from './lib/captureDriver.ts'
import { listAdbDevices, pickDevice } from './lib/devices.ts'
import { parsePhoneSuite } from './lib/e2eFlows.ts'
import { hostOnlySessionIO, withE2eSession } from './lib/e2eSession.ts'
import { bootSimulator, listSimulators } from './lib/iosCapture.ts'
import { maestroCommand } from './lib/maestro.ts'
import { startServer } from './virtual-board/server.ts'

export async function waitForApp(
  port: number,
  setup: { exitCode: number | null },
  signal: AbortSignal,
  launched: () => Promise<boolean> = async () => false,
  connectTimeoutMs = 2 * 60_000,
): Promise<void> {
  const deadline = Date.now() + 15 * 60_000
  let launchedAtMs: number | undefined
  while (Date.now() < deadline) {
    signal.throwIfAborted()
    if (setup.exitCode !== null) {
      throw new Error(`E2E setup exited before the app connected (exit ${setup.exitCode}).`)
    }
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(2000)]),
      })
      const targets = (await response.json()) as { appId?: string }[]
      if (targets.some((target) => target.appId === applicationId)) return
    } catch {
      // intentional-suppression: Metro is not reachable yet; the loop polls until the deadline.
    }
    if (launchedAtMs === undefined && (await launched())) launchedAtMs = Date.now()
    if (launchedAtMs !== undefined && Date.now() - launchedAtMs > connectTimeoutMs)
      throw new Error(
        `The app started but did not connect to Metro on port ${port} within ${Math.round(connectTimeoutMs / 1000)}s. Check the device screen for an error or the dev launcher.`,
      )
    await Bun.sleep(500)
  }
  throw new Error('Timed out waiting for the E2E app to connect to Metro.')
}

async function main(): Promise<void> {
  await maestroCommand()
  const args = Bun.argv.slice(2)
  const deviceFlag = args.indexOf('--device')
  const device = deviceFlag < 0 ? [] : args.splice(deviceFlag, 2)
  if (device.length && !device[1]) throw new Error('--device requires a name or serial')
  const suiteFlag = args.indexOf('--suite')
  const suiteArg = suiteFlag < 0 ? 'phone' : parsePhoneSuite(args.splice(suiteFlag, 2)[1])
  const platformFlag = args.indexOf('--platform')
  const platform = platformFlag < 0 ? 'android' : args.splice(platformFlag, 2)[1]
  if (platform !== 'ios' && platform !== 'android') throw new Error('Expected android or ios')
  const simulator =
    platform === 'ios'
      ? await pickDevice({
          title: 'E2E iOS simulator',
          items: await listSimulators(),
          id: (item) => item.udid,
          label: (item) => item.name,
          aliases: (item) => [item.name],
          hint: (item) => item.state,
          requested: device[1] ?? null,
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
          requested: device[1] ?? null,
          cacheKey: 'e2e-phone',
          emptyMessage: 'No Android phone connected',
        })
      ).serial

  await withE2eSession(
    async (session) => {
      const port = await session.port()
      const hub =
        suiteArg === 'phone'
          ? await startServer({
              port: await session.port(),
              lan: false,
              recording: 'replay-thor301',
              seed: 1,
              initial: { name: 'E2E VESC Board', topology: 'direct' },
            })
          : null
      const fixturePort = suiteArg === 'phone' ? await session.port() : null
      const fixtureServer =
        fixturePort != null
          ? Bun.serve({
              hostname: '127.0.0.1',
              port: fixturePort,
              fetch: () => new Response(Bun.file(FIXTURE_ZIP)),
            })
          : null

      try {
        if (hub && fixturePort != null) {
          const hubPort = hub.server.port!
          if (!simulator) {
            await adb(serial, 'reverse', `tcp:${hubPort}`, `tcp:${hubPort}`)
            await adb(serial, 'reverse', `tcp:${fixturePort}`, `tcp:${fixturePort}`)
          }
          session.env.EXPO_PUBLIC_VIRTUAL_HUB_URL = `http://127.0.0.1:${hubPort}`
          session.env.EXPO_PUBLIC_E2E_FIXTURE_URL = `http://127.0.0.1:${fixturePort}/screenshot-db.zip`
          console.log(
            `› Preparing ${platform} E2E (Metro :${port}, Virtual Hub :${hubPort}, fixture :${fixturePort})…`,
          )
        } else {
          console.log(`› Preparing ${platform} UI E2E (Metro :${port})…`)
        }

        session.env.E2E_METRO_PORT = String(port)

        if (!simulator) await adb(serial, 'shell', 'am', 'force-stop', applicationId)
        const setup = session.start([
          'bun',
          'run',
          platform,
          ...(simulator ? [] : ['--device']),
          serial,
          '--port',
          String(port),
        ])
        await waitForApp(
          port,
          setup,
          session.abort.signal,
          simulator ? undefined : () => isAppRunning(serial, applicationId),
        )
        console.log('› App connected. Running E2E flows…')
        await session.run([
          'bun',
          'run',
          'e2e:run',
          '--platform',
          platform,
          '--suite',
          suiteArg,
          '--device',
          serial,
          ...args,
        ])
      } finally {
        await fixtureServer?.stop(true)
        await hub?.stop()
      }
    },
    process.env,
    simulator ? hostOnlySessionIO : undefined,
  )
  console.log('E2E passed.')
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
