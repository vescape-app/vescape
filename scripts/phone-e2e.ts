import { applicationId } from '../src/config/appVariant.ts'
import { adb } from './lib/androidUiE2e.ts'
import { FIXTURE_ZIP } from './lib/captureDriver.ts'
import { listAdbDevices, pickDevice } from './lib/devices.ts'
import { withE2eSession } from './lib/e2eSession.ts'
import { maestroCommand } from './lib/maestro.ts'
import { startServer } from './virtual-board/server.ts'

export async function waitForApp(
  port: number,
  setup: { exitCode: number | null },
  signal: AbortSignal,
  timeoutMs = 15 * 60_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    signal.throwIfAborted()
    if (setup.exitCode !== null) {
      throw new Error(`Android E2E setup exited before the app connected (exit ${setup.exitCode}).`)
    }
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(2000)]),
      })
      const targets = (await response.json()) as { appId?: string }[]
      if (targets.some((target) => target.appId === applicationId)) return
    } catch {}
    await Bun.sleep(500)
  }
  throw new Error('Timed out waiting for the Android E2E app to connect to Metro.')
}

async function main(): Promise<void> {
  await maestroCommand()
  const args = Bun.argv.slice(2)
  const deviceFlag = args.indexOf('--device')
  const device = deviceFlag < 0 ? [] : args.splice(deviceFlag, 2)
  if (device.length && !device[1]) throw new Error('--device requires a name or serial')
  const target = await pickDevice({
    title: 'E2E phone',
    items: listAdbDevices().filter((device) => !device.isWatch),
    id: (device) => device.hardware,
    label: (device) => device.name,
    aliases: (device) => [device.serial, device.expoName],
    requested: device[1] ?? null,
    cacheKey: 'e2e-phone',
    emptyMessage: 'No Android phone connected',
  })

  await withE2eSession(async (session) => {
    const port = await session.port()
    const hubPort = await session.port()
    const fixturePort = await session.port()

    const hub = await startServer({
      port: hubPort,
      lan: false,
      recording: 'replay-thor301',
      seed: 1,
      initial: { name: 'E2E VESC Board', topology: 'direct' },
    })
    const fixtureServer = Bun.serve({
      hostname: '127.0.0.1',
      port: fixturePort,
      fetch: () => new Response(Bun.file(FIXTURE_ZIP)),
    })

    try {
      await adb(target.serial, 'reverse', `tcp:${hubPort}`, `tcp:${hubPort}`)
      await adb(target.serial, 'reverse', `tcp:${fixturePort}`, `tcp:${fixturePort}`)

      session.env.E2E_METRO_PORT = String(port)
      session.env.EXPO_PUBLIC_VIRTUAL_HUB_URL = `http://127.0.0.1:${hubPort}`
      session.env.EXPO_PUBLIC_E2E_FIXTURE_URL = `http://127.0.0.1:${fixturePort}/screenshot-db.zip`

      console.log(
        `› Preparing Android E2E (Metro :${port}, Virtual Hub :${hubPort}, fixture :${fixturePort})…`,
      )
      const setup = session.start([
        'bun',
        'run',
        'android',
        '--device',
        target.serial,
        '--port',
        String(port),
      ])
      await waitForApp(port, setup, session.abort.signal)
      console.log('› App connected. Running E2E flows…')
      await session.run(['bun', 'run', 'e2e:run', '--device', target.serial, ...args])
    } finally {
      await fixtureServer.stop(true)
      await hub.stop()
    }
  })
  process.exitCode = 0
  if (process.exitCode === 0) console.log('E2E passed.')
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
