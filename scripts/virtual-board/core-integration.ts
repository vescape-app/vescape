import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  ANDROID_DIR,
  ROOT,
  RunStopped,
  elapsedSeconds,
  hubSetup,
  hubSetupTimeoutMs,
  requireNativeTestHost,
  resultCell,
  resultSeconds,
  runNativeTests,
  runSuite,
  startTestHub,
  timeoutFromEnv,
} from './native-tests.ts'

const BOARDS = [
  { vesc: '6.05', refloat: '1.2.3' },
  { vesc: '6.05', refloat: '1.3.1' },
  { vesc: '8.00', refloat: '1.3.2' },
] as const
const SCENARIOS = [
  'session',
  'discovery',
  'link',
  'lifecycle',
  'telemetry',
  'config',
  'recording',
  'alerts',
  'move',
  'power-off',
] as const
const DEFAULT_TEST_TIMEOUT_MS = 30 * 60_000
const CASES_ENV = 'VESCAPE_CORE_INTEGRATION_CASES'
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
      join(ROOT, '.expo/core-integration-swift'),
      '--filter',
      'CoreSessionHubTests|CoreIntegrationTests',
    ],
    env: (scratch: string): Record<string, string> => ({
      CFFIXED_USER_HOME: join(scratch, 'ios-home'),
    }),
  },
  {
    name: 'Android',
    cwd: ANDROID_DIR,
    command: [
      './gradlew',
      '--no-daemon',
      ':vescape-core:testDebugUnitTest',
      '--tests',
      'expo.modules.vescapecore.integration.CoreIntegrationTest',
      ':vescape-core-jvm:test',
      '--tests',
      'app.vescape.core.integration.CoreSessionHubTest',
    ],
    env: (): Record<string, string> => ({}),
  },
] as const

async function run(): Promise<void> {
  const only = process.argv[2]?.toLowerCase()
  const selected = platforms.filter(({ name }) => only == null || name.toLowerCase() === only)
  if (selected.length === 0) throw new Error('Pick ios or android, or no argument for both')
  await requireNativeTestHost('Core integration tests', {
    ios: selected.some(({ name }) => name === 'iOS'),
    android: selected.some(({ name }) => name === 'Android'),
  })
  const timeoutMs = timeoutFromEnv('CORE_INTEGRATION_TEST_TIMEOUT_MS', DEFAULT_TEST_TIMEOUT_MS)
  const setupTimeoutMs = hubSetupTimeoutMs()
  const startedAtMs = performance.now()
  const scratch = await mkdtemp(join(tmpdir(), 'vescape-core-integration-'))
  try {
    const testHub = await startTestHub()
    const { server, hub, stop } = testHub
    const hubUrl = new URL(server.url).origin
    const results = BOARDS.flatMap(({ vesc, refloat }) =>
      SCENARIOS.map((scenario) => ({
        Board: `${vesc} × ${refloat}`,
        Scenario: scenario,
        iOS: '',
        Android: '',
      })),
    )
    let failed = false
    try {
      for (const { name, cwd, command, env } of selected) {
        const cases = []
        const boardIds: string[] = []
        const platformStartedAtMs = performance.now()
        try {
          for (const [index, { vesc, refloat }] of BOARDS.entries()) {
            const label = `${vesc} × ${refloat}`
            try {
              const [primary, spare] = await hubSetup(
                `${name} ${label}`,
                setupTimeoutMs,
                testHub,
                () =>
                  Promise.all(
                    [`${label} primary`, `${label} spare`].map(async (boardName) => {
                      const board = await hub.create({
                        name: `${name} ${boardName}`,
                        vesc,
                        refloat: `refloat-${refloat}`,
                      })
                      boardIds.push(board.id)
                      return board
                    }),
                  ),
              )
              cases.push({
                index,
                label,
                hubUrl,
                boardId: primary!.id,
                spareBoardId: spare!.id,
                vesc,
                refloat,
                refloatBase: refloat.replace(/-.*$/, ''),
                results: Object.fromEntries(
                  SCENARIOS.map((scenario) => [
                    scenario,
                    join(scratch, `${name}-${index}-${scenario}`),
                  ]),
                ),
              })
            } catch (error) {
              if (error instanceof RunStopped) throw error
              failed = true
              for (const row of results.filter((result) => result.Board === label)) {
                row[name] = 'FAIL (Hub setup)'
              }
              console.error(`${name} ${label}:`, error)
            }
          }
          if (cases.length > 0) {
            console.log(`Running ${name} core integration tests against ${cases.length} boards`)
            const passed = await runNativeTests({
              platform: name,
              suite: 'core integration tests',
              cwd,
              command,
              env: { ...env(scratch), [CASES_ENV]: JSON.stringify(cases) },
              timeoutMs,
            })
            if (!passed) failed = true
            for (const { label, results: paths } of cases) {
              for (const scenario of SCENARIOS) {
                const seconds = await resultSeconds(paths[scenario]!)
                const row = results.find(
                  (result) => result.Board === label && result.Scenario === scenario,
                )!
                row[name] = resultCell(seconds)
                if (seconds == null) failed = true
              }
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
    console.log(`Core integration total: ${elapsedSeconds(startedAtMs)} s`)
    if (failed) process.exitCode = 1
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

if (import.meta.main) await runSuite(run)
