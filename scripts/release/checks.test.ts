import { describe, expect, test } from 'bun:test'
import {
  RELEASE_CHECKS,
  releaseCheckTrailers,
  runReleaseChecks,
  type ReleaseCheckRun,
} from './checks'

const runs: ReleaseCheckRun[] = [
  { id: 'storage', command: ['storage'] },
  { id: 'ios-e2e', command: ['ios'] },
]

function dependencies(codes: number[], choice: 'retry' | 'skip' | 'stop') {
  const calls: string[] = []
  return {
    calls,
    deps: {
      run: async (command: readonly string[]) => {
        calls.push(command[0])
        return codes.shift() ?? 0
      },
      afterFailure: async () => choice,
      log: () => {},
    },
  }
}

describe('release checks', () => {
  test('stops at the first failure without running later checks', async () => {
    const { calls, deps } = dependencies([1], 'stop')
    await expect(runReleaseChecks(runs, deps)).rejects.toThrow('Storage tests failed')
    expect(calls).toEqual(['storage'])
  })

  test('requires a retried check to pass before continuing', async () => {
    const { calls, deps } = dependencies([1, 1, 0, 0], 'retry')
    const passed = await runReleaseChecks(runs, deps)
    expect(calls).toEqual(['storage', 'storage', 'storage', 'ios'])
    expect(passed).toEqual(['storage', 'ios-e2e'])
  })

  test('skips a failed check when chosen and omits it from passed ids', async () => {
    const { calls, deps } = dependencies([1, 0], 'skip')
    const passed = await runReleaseChecks(runs, deps)
    expect(calls).toEqual(['storage', 'ios'])
    expect(passed).toEqual(['ios-e2e'])
  })

  test('records skipped checks and binds storage trailers and passes to the tested tree', () => {
    expect(RELEASE_CHECKS.find((check) => check.id === 'storage')?.unchecked).toBe('skipped')
    expect(RELEASE_CHECKS.find((check) => check.id === 'server-contracts')?.unchecked).toBe(
      'skipped',
    )
    expect(releaseCheckTrailers(['storage', 'ios-e2e'], 'abc')).toBe(
      'Storage-Contracts: passed abc\nServer-Contracts: skipped\nAndroid-E2E: skipped\niOS-E2E: passed abc',
    )
    expect(releaseCheckTrailers(['storage', 'server-contracts'], 'abc')).toBe(
      'Storage-Contracts: passed abc\nServer-Contracts: passed abc\nAndroid-E2E: skipped\niOS-E2E: skipped',
    )
    expect(releaseCheckTrailers([], 'abc')).toBe(
      'Storage-Contracts: skipped abc\nServer-Contracts: skipped\nAndroid-E2E: skipped\niOS-E2E: skipped',
    )
  })
})
