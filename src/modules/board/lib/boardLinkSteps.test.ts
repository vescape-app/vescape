import { describe, expect, it } from 'bun:test'
import type { BoardCandidate, BoardProbeStep } from 'vescape-core'

import {
  boardLinkStatus,
  boardLinkSteps,
  type BoardLinkState,
} from '@/modules/board/lib/boardLinkSteps'

const candidate: BoardCandidate = { transport: 98, hasBms: true, refloatVersion: 'Refloat 1.2.1' }

function link(
  phase: BoardLinkState['phase'],
  step: BoardProbeStep | null,
  rest: Partial<BoardLinkState> = {},
): BoardLinkState {
  return {
    phase,
    progress: step ? { probeId: 'p', step, elapsedMs: 0 } : null,
    candidate: null,
    linked: false,
    ...rest,
  }
}
const states = (state: BoardLinkState) => boardLinkSteps(state).map((step) => step.state)

describe('boardLinkSteps', () => {
  it('starts on Bluetooth before the first event', () => {
    const steps = boardLinkSteps(link('linking', null))
    expect(steps.map((step) => step.state)).toEqual(['active', 'pending', 'pending', 'pending'])
    expect(steps[0]!.progress).toEqual({ done: 0, parts: 2 })
  })

  it('moves the ring inside a step and the caption with it', () => {
    const settings = boardLinkSteps(link('picking', 'motor-config', { candidate }))[3]!
    expect(settings).toMatchObject({
      state: 'active',
      caption: 'Reading motor config',
      progress: { done: 2, parts: 3 },
    })
  })

  it('treats the probe as finished while the first session event is still on its way', () => {
    expect(states(link('picking', 'bms', { candidate }))).toEqual([
      'done',
      'done',
      'done',
      'active',
    ])
  })

  it('keeps the results of a linked board', () => {
    const steps = boardLinkSteps(link('picking', 'completed', { candidate, linked: true }))
    expect(steps.map((step) => step.caption)).toEqual([
      'Connected',
      'CAN id 98',
      'Smart BMS, Refloat 1.2.1',
      'Saved on this phone',
    ])
  })

  it('says when the board has no BMS and no Refloat version', () => {
    const plain = { transport: 'direct', hasBms: false } as const
    const steps = boardLinkSteps(link('picking', 'session', { candidate: plain }))
    expect(steps[2]!.caption).toBe('Refloat version missing')
  })
})

describe('a failed link', () => {
  const failed = (step: BoardProbeStep | null) => link('failed', step)

  it('stops at the step that failed', () => {
    expect(states(failed(null))).toEqual(['failed', 'pending', 'pending', 'pending'])
    expect(states(failed('config'))).toEqual(['done', 'done', 'done', 'failed'])
  })

  it('blames the controller when a probe ends without telemetry', () => {
    expect(states(failed('bms'))).toEqual(['done', 'failed', 'pending', 'pending'])
  })

  it('tells a wrong device apart from a lost connection', () => {
    expect(boardLinkStatus(failed('connecting'))).toBe('No connection')
    expect(boardLinkStatus(failed('handshake'))).toBe('Not a VESC board')
    expect(boardLinkStatus(failed('identity'))).toBe('No controller')
    expect(boardLinkStatus(failed('config'))).toBe('Not finished')
  })
})
