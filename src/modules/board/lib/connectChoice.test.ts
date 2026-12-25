import { expect, test } from 'bun:test'
import type { WatchSession } from 'vescape-core'

import { getConnectChoice } from '@/modules/board/lib/connectChoice'

const adv = { id: 'adv', name: 'Floatwheel ADV' }
const gt = { id: 'gt', name: 'Funwheel GT' }
const boards = [adv, gt]
const nothing = { boardIds: [], switchBoardId: null }

function onWatch(boardId: string, takingOver = false): WatchSession {
  return { boardId, state: 'connected', recording: true, takingOver }
}

test('the selected Board in reach is named, also when another one is', () => {
  const choice = { kind: 'connect' as const, text: 'Connect to Floatwheel ADV' }
  expect(getConnectChoice(adv, boards, { boardIds: ['adv'], switchBoardId: null }, null)).toEqual(
    choice,
  )
  expect(
    getConnectChoice(adv, boards, { boardIds: ['adv', 'gt'], switchBoardId: 'gt' }, null),
  ).toEqual(choice)
})

test('another Board in reach is offered as a switch', () => {
  expect(getConnectChoice(adv, boards, { boardIds: ['gt'], switchBoardId: 'gt' }, null)).toEqual({
    kind: 'switch',
    text: 'Switch to Funwheel GT',
    boardId: 'gt',
  })
})

test('without a Board to name the button keeps its plain text', () => {
  const plain = { kind: 'connect' as const, text: 'Connect to the board' }
  expect(getConnectChoice(adv, boards, nothing, null)).toEqual(plain)
  expect(getConnectChoice(adv, boards, { boardIds: ['gt'], switchBoardId: null }, null)).toEqual(
    plain,
  )
  expect(getConnectChoice(adv, [adv], { boardIds: ['gt'], switchBoardId: 'gt' }, null)).toEqual(
    plain,
  )
})

test('a Board held by the watch comes before every Board in reach', () => {
  const takeOver = { kind: 'takeOver' as const, text: 'Take over Floatwheel ADV from watch' }
  const everything = { boardIds: ['adv', 'gt'], switchBoardId: 'gt' }
  expect(getConnectChoice(adv, boards, nothing, onWatch('adv'))).toEqual({
    ...takeOver,
    boardId: 'adv',
  })
  expect(getConnectChoice(adv, boards, everything, onWatch('adv'))).toEqual({
    ...takeOver,
    boardId: 'adv',
  })
  expect(getConnectChoice(gt, boards, everything, onWatch('adv'))).toEqual({
    ...takeOver,
    boardId: 'adv',
  })
})

test('a running takeover and a Board the phone does not know keep a clear text', () => {
  expect(getConnectChoice(adv, boards, nothing, onWatch('gt', true))).toEqual({
    kind: 'takingOver',
    text: 'Taking over Funwheel GT…',
    boardId: 'gt',
  })
  expect(getConnectChoice(adv, boards, nothing, onWatch('gone')).text).toBe(
    'Take over the board from watch',
  )
})
