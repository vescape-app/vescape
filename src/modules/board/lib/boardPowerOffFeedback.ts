import type { BoardPowerOffOutcome } from 'vescape-core'

export interface BoardPowerOffFeedback {
  message: string
  variant: 'success' | 'error'
}

export function boardPowerOffFeedback(outcome: BoardPowerOffOutcome): BoardPowerOffFeedback {
  switch (outcome) {
    case 'powered-off':
      return { message: 'Board powered off', variant: 'success' }
    case 'did-not-power-off':
      return { message: 'Board did not power off. Restart before riding.', variant: 'error' }
    case 'not-idle':
      return { message: 'Stop the board to power off', variant: 'error' }
    case 'not-trusted':
      return { message: 'Wait for board verification to finish', variant: 'error' }
    case 'not-supported':
      return { message: 'Power off not supported on this controller', variant: 'error' }
    case 'busy':
      return { message: 'Board is busy, try again', variant: 'error' }
    case 'not-connected':
    case 'send-failed':
      return { message: 'Could not power off board', variant: 'error' }
  }
}
