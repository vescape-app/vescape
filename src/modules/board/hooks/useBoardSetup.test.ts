import { expect, mock, test } from 'bun:test'

const calls: boolean[] = []
mock.module('vescape-core', () => ({
  setBoardSetupOpen: (open: boolean) => calls.push(open),
}))

const { openBoardSetup } = await import('./useBoardSetup')

test('setup stays open while one screen replaces another', () => {
  const closeScan = openBoardSetup()
  const closeLink = openBoardSetup()
  closeScan()
  expect(calls).toEqual([true])
  closeLink()
  expect(calls).toEqual([true, false])
})
