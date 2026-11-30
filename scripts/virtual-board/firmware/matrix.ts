import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { startServer } from '../server.ts'
import { LUKASH_REFLOAT, VEDDERB_BLDC, manifestPairs } from './manifest.ts'

const PITCH_DEG = 2.5
const TELEMETRY_PRIME_MS = 50
const CLIENT_TIMEOUT_MS = 15_000
const NATIVE_ROOT = join(import.meta.dir, '../../../modules/vescape-core/ios')
const NATIVE_SOURCES = [
  'protocol/VescProtocol.swift',
  'protocol/VescNumeric.swift',
  'config/McconfDecoder.swift',
  'config/McconfLayouts.swift',
  'config/RefloatConfigProtocol.swift',
  'config/RefloatConfigSchema.swift',
  'config/RefloatXmlNode.swift',
  'config/RefloatConfigFieldDecoder.swift',
  'config/RefloatConfigEncoder.swift',
  'config/RefloatConfigErrorCode.swift',
  'config/RefloatFieldOverlay.swift',
  'config/RefloatConfigWriteVerifier.swift',
]

async function run(): Promise<void> {
  if (process.platform !== 'darwin')
    throw new Error('The firmware matrix needs macOS and Xcode command-line tools')
  const scratch = await mkdtemp(join(tmpdir(), 'vescape-fw-matrix-'))
  try {
    const client = join(scratch, 'matrix-client')
    const compile = Bun.spawn(
      [
        'swiftc',
        '-o',
        client,
        join(import.meta.dir, 'MatrixClient.swift'),
        ...NATIVE_SOURCES.map((source) => join(NATIVE_ROOT, source)),
      ],
      { stdout: 'inherit', stderr: 'inherit' },
    )
    if ((await compile.exited) !== 0) throw new Error('Could not compile the native matrix client')

    const { server, hub, stop } = await startServer({
      port: 0,
      lan: false,
      recording: 'replay-thor301',
      seed: 1,
      initial: null,
      log: () => {},
    })
    const results = []
    try {
      for (const { firmware, pkg } of manifestPairs()) {
        let boardId: string | undefined
        const startMs = performance.now()
        let result = 'PASS'
        let failure = ''
        try {
          const board = await hub.create({ vesc: firmware.id, refloat: pkg.id, powered: false })
          boardId = board.id
          board.ride.overrides.pitchDeg = PITCH_DEG
          board.faults.fragmentBytes = 64
          await hub.power(board, true)
          const prime = board.backend.tick(TELEMETRY_PRIME_MS)
          if (!prime) throw new Error('Could not prime firmware telemetry')
          await prime
          const url = new URL('/board', server.url)
          url.protocol = 'ws:'
          url.searchParams.set('id', board.id)
          const swift = Bun.spawn(
            [
              client,
              url.href,
              firmware.repo.id === VEDDERB_BLDC.id ? firmware.id : '',
              pkg.repo.id === LUKASH_REFLOAT.id ? pkg.id.replace(/^refloat-/, '') : '',
              String(PITCH_DEG),
            ],
            { stderr: 'pipe', timeout: CLIENT_TIMEOUT_MS },
          )
          const [code, stderr] = await Promise.all([
            swift.exited,
            new Response(swift.stderr).text(),
          ])
          if (code !== 0) {
            const reason = swift.signalCode ? `signal ${swift.signalCode}` : `code ${code}`
            throw new Error(stderr.trim() || `matrix client exited with ${reason}`)
          }
          const backend = board.status().backend
          if (backend.kind !== 'emulated') throw new Error('Expected an emulated board')
          if (backend.lastConfigWrite !== 'rejected')
            throw new Error(
              `Expected firmware to reject bad signature, got ${backend.lastConfigWrite}`,
            )
        } catch (error) {
          result = 'FAIL'
          failure = error instanceof Error ? error.message : String(error)
        } finally {
          if (boardId) await hub.remove(boardId)
        }
        results.push({
          VESC: firmware.id,
          Refloat: pkg.id,
          Result: result,
          'Time (s)': ((performance.now() - startMs) / 1000).toFixed(2),
          Detail: failure,
        })
      }
    } finally {
      await stop()
    }
    console.table(results)
    const passed = results.filter(({ Result }) => Result === 'PASS').length
    console.log(`${passed}/${results.length} firmware pairs passed`)
    if (passed !== results.length) process.exitCode = 1
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

if (import.meta.main) await run()
