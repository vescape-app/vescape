import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { startServer } from '../server.ts'
import { LUKASH_REFLOAT, VEDDERB_BLDC, manifestPairs } from './manifest.ts'

const PITCH_DEG = 2.5
const TELEMETRY_PRIME_MS = 50
const ROOT = join(import.meta.dir, '../../..')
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
    supported: process.platform === 'darwin',
  },
  {
    name: 'Android',
    cwd: join(ROOT, 'android'),
    command: [
      './gradlew',
      ':vescape-core:testDebugUnitTest',
      '--tests',
      'expo.modules.vescapecore.protocol.FirmwareProtocolTest',
    ],
    supported: true,
  },
] as const

type Platform = (typeof platforms)[number]['name']

async function run(): Promise<void> {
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
    const pairs = manifestPairs()
    const results = pairs.map(({ firmware, pkg }) => ({
      VESC: firmware.id,
      Refloat: pkg.id,
      iOS: '',
      Android: '',
    }))
    let failed = false
    try {
      for (const { name, cwd, command, supported } of platforms) {
        if (!supported) {
          for (const result of results) result[name] = 'SKIP (requires macOS)'
          continue
        }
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
            if (!(await runTests(name, cwd, command, cases))) failed = true
            for (const { index, resultPath } of cases) {
              const file = Bun.file(resultPath)
              const seconds = (await file.exists()) ? Number(await file.text()) : Number.NaN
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
): Promise<boolean> {
  console.log(`Running ${platform} firmware protocol tests against ${cases.length} pairs`)
  try {
    const native = Bun.spawn([...command], {
      cwd,
      env: {
        ...process.env,
        NODE_BINARY: Bun.which('node') ?? 'node',
        VESCAPE_FW_PROTOCOL_CASES: JSON.stringify(cases),
      },
      stdout: 'inherit',
      stderr: 'inherit',
    })
    const code = await native.exited
    if (code === 0) return true
    console.error(`${platform} test command exited with ${native.signalCode ?? code}`)
  } catch (error) {
    console.error(`Could not run ${platform} firmware protocol tests:`, error)
  }
  return false
}

function elapsedSeconds(startedAtMs: number): string {
  return ((performance.now() - startedAtMs) / 1000).toFixed(3)
}

if (import.meta.main) await run()
