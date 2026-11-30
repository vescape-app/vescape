import { constants } from 'node:fs'
import { access, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { startServer } from '../server.ts'
import { LUKASH_REFLOAT, VEDDERB_BLDC, manifestPairs } from './manifest.ts'
import { waitForProcessGroup } from './process-timeout.ts'

const PITCH_DEG = 2.5
const TELEMETRY_PRIME_MS = 50
const ROOT = join(import.meta.dir, '../../..')
const ANDROID_DIR = join(ROOT, 'android')
const DEFAULT_TEST_TIMEOUT_MS = 15 * 60_000
const platforms = [
  {
    name: 'iOS',
    cwd: join(ROOT, 'modules/vescape-core'),
    command: [
      'swift',
      'test',
      '--manifest-cache',
      'none',
      '--scratch-path',
      join(ROOT, '.expo/fw-protocol-swift'),
      '--filter',
      'FirmwareProtocolTests',
    ],
  },
  {
    name: 'Android',
    cwd: ANDROID_DIR,
    command: [
      './gradlew',
      ':vescape-core:testDebugUnitTest',
      '--tests',
      'expo.modules.vescapecore.protocol.FirmwareProtocolTest',
    ],
  },
] as const

type Platform = (typeof platforms)[number]['name']

async function run(): Promise<void> {
  if (process.platform !== 'darwin') {
    throw new Error('Firmware protocol tests require macOS to compile and run the C firmware')
  }
  try {
    await access(join(ANDROID_DIR, 'gradlew'), constants.X_OK)
  } catch {
    throw new Error(
      'Firmware protocol tests need an executable android/gradlew. Run bun x expo prebuild --platform android --no-install',
    )
  }
  const pairs = manifestPairs()
  if (pairs.length === 0) throw new Error('The firmware manifest contains no firmware pairs')
  const timeoutMs = Number(process.env.FW_PROTOCOL_TEST_TIMEOUT_MS ?? DEFAULT_TEST_TIMEOUT_MS)
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2_147_483_647) {
    throw new Error('FW_PROTOCOL_TEST_TIMEOUT_MS must be a positive integer up to 2147483647')
  }
  const startedAtMs = performance.now()
  const scratch = await mkdtemp(join(tmpdir(), 'vescape-fw-protocol-'))
  try {
    const { server, hub, stop } = await startServer({
      port: 0,
      lan: false,
      recording: 'replay-thor301',
      seed: 1,
      initial: null,
      log: () => {},
    })
    const results = pairs.map(({ firmware, pkg }) => ({
      VESC: firmware.id,
      Refloat: pkg.id,
      iOS: '',
      Android: '',
    }))
    let failed = false
    try {
      for (const { name, cwd, command } of platforms) {
        const cases = []
        const boardIds: string[] = []
        const platformStartedAtMs = performance.now()
        try {
          for (const [index, { firmware, pkg }] of pairs.entries()) {
            try {
              const board = await hub.create({ vesc: firmware.id, refloat: pkg.id, powered: false })
              boardIds.push(board.id)
              board.ride.overrides.pitchDeg = PITCH_DEG
              board.faults.fragmentBytes = 64
              await hub.power(board, true)
              const prime = board.backend.tick(TELEMETRY_PRIME_MS)
              if (!prime) throw new Error('Could not prime firmware telemetry')
              await prime
              const socketUrl = new URL('/board', server.url)
              socketUrl.protocol = 'ws:'
              socketUrl.searchParams.set('id', board.id)
              cases.push({
                index,
                label: `${firmware.id} × ${pkg.id}`,
                socketUrl: socketUrl.href,
                stateUrl: new URL(`/api/boards/${board.id}/state`, server.url).href,
                firmware: firmware.repo.id === VEDDERB_BLDC.id ? firmware.id : '',
                refloat: pkg.repo.id === LUKASH_REFLOAT.id ? pkg.id.replace(/^refloat-/, '') : '',
                pitchDeg: PITCH_DEG,
                resultPath: join(scratch, `${name}-${index}`),
              })
            } catch (error) {
              failed = true
              results[index]![name] = 'FAIL (Hub setup)'
              console.error(`${name} ${firmware.id} × ${pkg.id}:`, error)
            }
          }
          if (cases.length > 0) {
            if (!(await runTests(name, cwd, command, cases, timeoutMs))) failed = true
            for (const { index, resultPath } of cases) {
              const file = Bun.file(resultPath)
              const raw = (await file.exists()) ? (await file.text()).trim() : ''
              const seconds = raw === '' ? Number.NaN : Number(raw)
              const passed = Number.isFinite(seconds) && seconds >= 0
              results[index]![name] = passed ? `PASS (${seconds.toFixed(3)} s)` : 'FAIL'
              if (!passed) failed = true
            }
          }
        } finally {
          await Promise.all(boardIds.map((id) => hub.remove(id)))
        }
        console.log(`${name} total: ${elapsedSeconds(platformStartedAtMs)} s`)
      }
    } finally {
      await stop()
    }
    console.table(results)
    console.log(`Firmware protocol total: ${elapsedSeconds(startedAtMs)} s`)
    if (failed) process.exitCode = 1
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

async function runTests(
  platform: Platform,
  cwd: string,
  command: readonly string[],
  cases: object[],
  timeoutMs: number,
): Promise<boolean> {
  console.log(`Running ${platform} firmware protocol tests against ${cases.length} pairs`)
  try {
    const native = Bun.spawn([...command], {
      cwd,
      detached: true,
      env: {
        ...process.env,
        NODE_BINARY: Bun.which('node') ?? 'node',
        VESCAPE_FW_PROTOCOL_CASES: JSON.stringify(cases),
      },
      stdout: 'inherit',
      stderr: 'inherit',
    })
    if (await waitForProcessGroup(native, timeoutMs)) {
      console.error(`${platform} test command exceeded its ${timeoutMs} ms timeout`)
    } else {
      if (native.exitCode === 0) return true
      console.error(`${platform} test command exited with ${native.signalCode ?? native.exitCode}`)
    }
  } catch (error) {
    console.error(`Could not run ${platform} firmware protocol tests:`, error)
  }
  return false
}

function elapsedSeconds(startedAtMs: number): string {
  return ((performance.now() - startedAtMs) / 1000).toFixed(3)
}

if (import.meta.main) await run()
