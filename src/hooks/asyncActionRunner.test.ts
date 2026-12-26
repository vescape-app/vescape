import { describe, expect, it, spyOn } from 'bun:test'

import { createAsyncActionRunner, type AsyncActionState } from '@/hooks/asyncActionRunner'
import { errorMessage } from '@/helpers/error'

function setup() {
  const states: AsyncActionState<string>[] = []
  const runner = createAsyncActionRunner<string>((state) => states.push(state))
  return { runner, latest: () => states.at(-1) }
}

function silenceWarnings() {
  return spyOn(console, 'warn').mockImplementation(() => {})
}

describe('createAsyncActionRunner', () => {
  it('ignores a second run of the same key until the first settles', async () => {
    const { runner, latest } = setup()
    const gate = Promise.withResolvers<boolean>()
    let calls = 0
    const task = () => {
      calls += 1
      return gate.promise
    }

    const first = runner.run(task, 'failed')
    expect(await runner.run(task, 'failed')).toBe(false)
    expect(calls).toBe(1)
    expect(latest()).toEqual({ pendingKeys: ['default'], error: null })

    gate.resolve(true)
    expect(await first).toBe(true)
    expect(latest()).toEqual({ pendingKeys: [], error: null })
    expect(await runner.run(task, 'failed')).toBe(true)
  })

  it('runs different keys at the same time and keeps the error of the one that failed', async () => {
    const warn = silenceWarnings()
    const { runner, latest } = setup()
    const slow = Promise.withResolvers<boolean>()

    const pending = runner.run(() => slow.promise, 'slow failed', 'slow')
    await runner.run(() => Promise.reject(new Error('offline')), 'fast failed', 'fast')
    expect(latest()).toEqual({ pendingKeys: ['slow'], error: 'fast failed' })

    slow.resolve(true)
    await pending
    expect(latest()).toEqual({ pendingKeys: [], error: 'fast failed' })
    warn.mockRestore()
  })

  it('clears the old error when the action is retried', async () => {
    const warn = silenceWarnings()
    const { runner, latest } = setup()
    const failure = (error: unknown) => errorMessage(error, 'Could not save')
    expect(await runner.run(() => Promise.reject(new Error('Board busy')), failure)).toBe(false)
    expect(latest()).toEqual({ pendingKeys: [], error: 'Board busy' })

    const retry = runner.run(() => Promise.resolve(), failure)
    expect(latest()).toEqual({ pendingKeys: ['default'], error: null })
    expect(await retry).toBe(true)
    warn.mockRestore()
  })

  it('treats a task that resolves to false as a failure without a cause', async () => {
    const { runner, latest } = setup()
    const succeeded = await runner.run(
      () => Promise.resolve(false),
      (error) => errorMessage(error, 'Not accepted'),
    )
    expect(succeeded).toBe(false)
    expect(latest()?.error).toBe('Not accepted')

    runner.clearError()
    expect(latest()?.error).toBeNull()
  })

  it('stays silent when the failure maps to no message', async () => {
    const warn = silenceWarnings()
    const { runner, latest } = setup()
    expect(
      await runner.run(
        () => Promise.reject(new Error('cancelled')),
        () => null,
      ),
    ).toBe(false)
    expect(latest()).toEqual({ pendingKeys: [], error: null })
    warn.mockRestore()
  })
})
