import { describe, expect, test } from 'bun:test'

import { boardPowerOffFeedback } from './boardPowerOffFeedback'

describe('boardPowerOffFeedback', () => {
  test('maps powered-off to success message', () => {
    expect(boardPowerOffFeedback('powered-off')).toEqual({
      message: 'Board powered off',
      variant: 'success',
    })
  })

  test('maps did-not-power-off and refusal outcomes to error messages', () => {
    expect(boardPowerOffFeedback('did-not-power-off')).toEqual({
      message: 'Board did not power off. Restart before riding.',
      variant: 'error',
    })
    expect(boardPowerOffFeedback('not-idle').variant).toBe('error')
    expect(boardPowerOffFeedback('not-trusted').variant).toBe('error')
    expect(boardPowerOffFeedback('not-supported').variant).toBe('error')
    expect(boardPowerOffFeedback('busy').variant).toBe('error')
    expect(boardPowerOffFeedback('not-connected').variant).toBe('error')
    expect(boardPowerOffFeedback('send-failed').variant).toBe('error')
  })
})
