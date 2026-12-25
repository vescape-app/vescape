import { expect, test } from 'bun:test'

import { getConnectChoice } from '@/modules/board/lib/connectChoice'

const adv = { id: 'adv', name: 'Floatwheel ADV' }
const gt = { id: 'gt', name: 'Funwheel GT' }
const boards = [adv, gt]

test('the selected Board in reach is named, also when another one is', () => {
  const choice = { text: 'Connect to Floatwheel ADV', switchBoardId: null }
  expect(getConnectChoice(adv, boards, { boardIds: ['adv'], switchBoardId: null })).toEqual(choice)
  expect(getConnectChoice(adv, boards, { boardIds: ['adv', 'gt'], switchBoardId: 'gt' })).toEqual(
    choice,
  )
})

test('another Board in reach is offered as a switch', () => {
  expect(getConnectChoice(adv, boards, { boardIds: ['gt'], switchBoardId: 'gt' })).toEqual({
    text: 'Switch to Funwheel GT',
    switchBoardId: 'gt',
  })
})

test('without a Board to name the button keeps its plain text', () => {
  const plain = { text: 'Connect to the board', switchBoardId: null }
  expect(getConnectChoice(adv, boards, { boardIds: [], switchBoardId: null })).toEqual(plain)
  expect(getConnectChoice(adv, boards, { boardIds: ['gt'], switchBoardId: null })).toEqual(plain)
  expect(getConnectChoice(adv, [adv], { boardIds: ['gt'], switchBoardId: 'gt' })).toEqual(plain)
})
