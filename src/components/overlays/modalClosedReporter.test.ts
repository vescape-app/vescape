import { afterEach, beforeEach, describe, expect, jest, mock, test } from 'bun:test'

import {
  createModalClosedReporter,
  NATIVE_DISMISS_TIMEOUT_MS,
} from '@/components/overlays/modalClosedReporter'

function setup() {
  const onClosed = mock()
  const reporter = createModalClosedReporter(true)
  reporter.listen(onClosed)
  return { reporter, onClosed }
}

beforeEach(() => void jest.useFakeTimers())
afterEach(() => void jest.useRealTimers())

describe('modal closed reporter waiting for the native dismissal', () => {
  test('reports once when the native event arrives', () => {
    const { reporter, onClosed } = setup()
    reporter.setMounted(true)
    reporter.setMounted(false)
    expect(onClosed).not.toHaveBeenCalled()
    reporter.report()
    jest.advanceTimersByTime(NATIVE_DISMISS_TIMEOUT_MS)
    expect(onClosed).toHaveBeenCalledTimes(1)
  })

  test('reports once by itself when the native event is late or lost', () => {
    const { reporter, onClosed } = setup()
    reporter.setMounted(true)
    reporter.setMounted(false)
    jest.advanceTimersByTime(NATIVE_DISMISS_TIMEOUT_MS)
    reporter.report()
    expect(onClosed).toHaveBeenCalledTimes(1)
  })

  test('a reopen cancels the wait, and the next close still reports', () => {
    const { reporter, onClosed } = setup()
    reporter.setMounted(true)
    reporter.setMounted(false)
    reporter.setMounted(true)
    reporter.report()
    jest.advanceTimersByTime(NATIVE_DISMISS_TIMEOUT_MS)
    expect(onClosed).not.toHaveBeenCalled()
    reporter.setMounted(false)
    jest.advanceTimersByTime(NATIVE_DISMISS_TIMEOUT_MS)
    expect(onClosed).toHaveBeenCalledTimes(1)
  })

  test('unmounting cancels the wait', () => {
    const { reporter, onClosed } = setup()
    reporter.setMounted(true)
    reporter.setMounted(false)
    reporter.cancelFallback()
    jest.advanceTimersByTime(NATIVE_DISMISS_TIMEOUT_MS)
    expect(onClosed).not.toHaveBeenCalled()
  })
})
