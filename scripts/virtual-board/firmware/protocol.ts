import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  ANDROID_DIR,
  ROOT,
  elapsedSeconds,
  requireNativeTestHost,
  resultCell,
  resultSeconds,
  runNativeTests,
  timeoutFromEnv,
} from '../native-tests.ts'
import { startServer } from '../server.ts'
import { LUKASH_REFLOAT, VEDDERB_BLDC, manifestPairs } from './manifest.ts'

const PITCH_DEG = 2.5
const TELEMETRY_PRIME_MS = 50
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

async function run(): Promise<void> {
  await requireNativeTestHost('Firmware protocol tests')
  const pairs = manifestPairs()
  if (pairs.length === 0) throw new Error('The firmware manifest contains no firmware pairs')
  const timeoutMs = timeoutFromEnv('FW_PROTOCOL_TEST_TIMEOUT_MS', DEFAULT_TEST_TIMEOUT_MS)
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
            console.log(`Running ${name} firmware protocol tests against ${cases.length} pairs`)
            const passed = await runNativeTests({
              platform: name,
              suite: 'firmware protocol tests',
              cwd,
              command,
              env: { VESCAPE_FW_PROTOCOL_CASES: JSON.stringify(cases) },
              timeoutMs,
            })
            if (!passed) failed = true
            for (const { index, resultPath } of cases) {
              const seconds = await resultSeconds(resultPath)
              results[index]![name] = resultCell(seconds)
              if (seconds == null) failed = true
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

if (import.meta.main) await run()
