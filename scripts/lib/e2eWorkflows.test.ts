import { expect, test } from 'bun:test'
import { CONNECT_CASES } from './connectCases.ts'
import {
  iosWorkflowCommand,
  readE2eArgs,
  runWorkflowPlan,
  workflowCommand,
  workflowPlan,
} from './e2eWorkflows.ts'
import { selectCases } from './smokeCore.ts'

test('default plan covers every suite once and pins the same selected phone to setup and tests', () => {
  const args = readE2eArgs([])
  const plan = workflowPlan(args.suite ?? 'all')
  expect(plan).toEqual(['core', 'smoke', 'phone', 'ui', 'connect', 'watch', 'public-ride', 'sync'])
  for (const suite of plan) {
    const command = workflowCommand(
      suite,
      { serial: 'emulator-1234', name: 'Selected_Phone' },
      null,
    )
    expect(command.slice(-2)).toEqual([
      '--device',
      suite === 'watch' || suite === 'public-ride' ? 'Selected_Phone' : 'emulator-1234',
    ])
    if (suite === 'core') expect(command[2]).toBe('scripts/core-e2e.ts')
    if (suite === 'ui') expect(command).toContain('--suite')
    if (suite === 'connect') expect(command[2]).toBe('scripts/connect-e2e.ts')
    if (suite === 'public-ride') expect(command[2]).toBe('e2e:public-ride')
    if (suite === 'sync') expect(command[2]).toBe('e2e:sync')
  }
  expect(
    workflowCommand('connect', { serial: 'emulator-1234', name: 'Selected_Phone' }, 'auto-start'),
  ).toEqual([
    'bun',
    'run',
    'scripts/connect-e2e.ts',
    '--device',
    'emulator-1234',
    '--flow',
    'auto-start',
  ])
  expect(workflowPlan('all', 'ios')).toEqual(['core', 'phone', 'connect'])
  expect(workflowPlan('core', 'ios')).toEqual(['core'])
  expect(workflowPlan('connect', 'ios')).toEqual(['connect'])
  expect(() => workflowPlan('watch', 'ios')).toThrow('iOS E2E supports')
  expect(iosWorkflowCommand('core', 'iPhone 17', 'silent-drop')).toEqual([
    'bun',
    'run',
    'scripts/core-e2e.ts',
    '--platform',
    'ios',
    '--device',
    'iPhone 17',
    '--flow',
    'silent-drop',
  ])
  expect(iosWorkflowCommand('connect', 'iPhone 17', 'resume-after-kill')).toEqual([
    'bun',
    'run',
    'scripts/connect-e2e.ts',
    '--platform',
    'ios',
    '--device',
    'iPhone 17',
    '--flow',
    'resume-after-kill',
  ])
  expect(readE2eArgs(['--platform', 'ios', '--flow', 'history'])).toMatchObject({
    platform: 'ios',
    suite: 'phone',
    flow: 'history',
  })
  expect(readE2eArgs(['--platform', 'ios', '--suite', 'core', '--flow', 'old-link'])).toMatchObject(
    {
      platform: 'ios',
      suite: 'core',
      flow: 'old-link',
    },
  )
  expect(
    readE2eArgs(['--platform', 'ios', '--suite', 'connect', '--flow', 'resume-after-kill']),
  ).toMatchObject({
    platform: 'ios',
    suite: 'connect',
    flow: 'resume-after-kill',
  })
  expect(() => readE2eArgs(['--platform', 'macos'])).toThrow('--platform requires')
  expect(readE2eArgs(['--suite', 'core']).suite).toBe('core')
  expect(readE2eArgs(['--suite', 'connect']).suite).toBe('connect')
  expect(readE2eArgs(['--suite', 'public-ride']).suite).toBe('public-ride')
  expect(readE2eArgs(['--suite', 'sync']).suite).toBe('sync')
  expect(readE2eArgs(['--flow', 'history']).suite).toBe('phone')
  expect(readE2eArgs(['--suite', 'core', '--flow', 'silent-drop']).suite).toBe('core')
  expect(readE2eArgs(['--suite', 'ui', '--flow', 'components']).suite).toBe('ui')
  expect(readE2eArgs(['--suite', 'smoke', '--flow', '02-alerts']).suite).toBe('smoke')
  expect(readE2eArgs(['--suite', 'connect', '--flow', 'auto-start']).suite).toBe('connect')
  expect(() => readE2eArgs(['--all', '--flow', 'history'])).toThrow('--flow requires')
  expect(() => readE2eArgs(['--suite', 'unknown'])).toThrow('Unknown suite')
  expect(() => readE2eArgs(['--device', '--all'])).toThrow('Missing value')
})

test('connect case selection filters by platform and rejects cross-platform requests', () => {
  const iosCases = selectCases(CONNECT_CASES, [], 'ios').map((item) => item.name)
  const androidCases = selectCases(CONNECT_CASES, [], 'android').map((item) => item.name)
  expect(iosCases).toContain('resume-after-kill')
  expect(iosCases).not.toContain('auto-start')
  expect(androidCases).toContain('auto-start')
  expect(androidCases).not.toContain('resume-after-kill')
  expect(() => selectCases(CONNECT_CASES, ['resume-after-kill'], 'android')).toThrow(
    'runs on ios only',
  )
  expect(() => selectCases(CONNECT_CASES, ['auto-start'], 'ios')).toThrow('runs on android only')
})

test('suites run one at a time and a failed suite does not stop the rest, but fails the run', async () => {
  const events: string[] = []
  let active = false
  await expect(
    runWorkflowPlan(
      ['smoke', 'phone', 'ui', 'sync'],
      async (suite) => {
        expect(active).toBe(false)
        active = true
        events.push(`start ${suite}`)
        await Bun.sleep(1)
        active = false
        if (suite === 'phone' || suite === 'sync') throw new Error(`${suite} assertion failed`)
      },
      (suite, status) => events.push(`${suite} ${status}`),
      new AbortController().signal,
    ),
  ).rejects.toThrow('phone: phone assertion failed\nsync: sync assertion failed')
  expect(events).toEqual([
    'start smoke',
    'smoke passed',
    'start phone',
    'phone failed',
    'start ui',
    'ui passed',
    'start sync',
    'sync failed',
  ])
})

test('cancelling the run starts no further suites and reports them as not run', async () => {
  const events: string[] = []
  const cancellation = new AbortController()
  await expect(
    runWorkflowPlan(
      ['smoke', 'phone', 'ui'],
      async (suite) => {
        events.push(`start ${suite}`)
        if (suite !== 'phone') return
        cancellation.abort(new Error('E2E interrupted'))
        throw cancellation.signal.reason
      },
      (suite, status) => events.push(`${suite} ${status}`),
      cancellation.signal,
    ),
  ).rejects.toThrow('E2E interrupted')
  expect(events).toEqual([
    'start smoke',
    'smoke passed',
    'start phone',
    'phone failed',
    'ui not run',
  ])
})
