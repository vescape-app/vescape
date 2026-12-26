import { describe, expect, test } from 'bun:test'

import { createOverlayController } from '@/components/overlays/overlayController'

function setup() {
  const ran: string[] = []
  const overlay = createOverlayController<string>()
  const unmount = overlay.subscribe(() => {})
  return { overlay, unmount, ran, run: (name: string) => () => void ran.push(name) }
}

describe('overlay controller', () => {
  test('keeps the value on screen until the exit has finished', () => {
    const { overlay } = setup()
    overlay.open('voltage')
    overlay.close()
    expect(overlay.getState()).toEqual({ visible: false, value: 'voltage' })
    overlay.onClosed()
    expect(overlay.getState()).toEqual({ visible: false, value: null })
  })

  test('runs the action once, after the exit, when the overlay already reads as closed', () => {
    const { overlay, ran, run } = setup()
    overlay.open('a')
    overlay.closeThen(run('next'))
    overlay.close()
    expect(ran).toEqual([])
    overlay.onClosed()
    overlay.onClosed()
    expect(ran).toEqual(['next'])
  })

  test('an action may open the same overlay again', () => {
    const { overlay } = setup()
    overlay.open('a')
    overlay.closeThen(() => overlay.open('b'))
    overlay.onClosed()
    expect(overlay.getState()).toEqual({ visible: true, value: 'b' })
  })

  test('reopening during the exit drops the action and ignores a late exit report', () => {
    const { overlay, ran, run } = setup()
    overlay.open('a')
    overlay.closeThen(run('next'))
    overlay.open('b')
    overlay.onClosed()
    expect(overlay.getState()).toEqual({ visible: true, value: 'b' })
    overlay.close()
    overlay.onClosed()
    expect(ran).toEqual([])
  })

  test('unmounting during the exit drops the action', () => {
    const { overlay, unmount, ran, run } = setup()
    overlay.open('a')
    overlay.closeThen(run('next'))
    unmount()
    overlay.onClosed()
    expect(ran).toEqual([])
  })

  test('the last of two closeThen calls wins', () => {
    const { overlay, ran, run } = setup()
    overlay.open('a')
    overlay.closeThen(run('first'))
    overlay.closeThen(run('second'))
    overlay.onClosed()
    expect(ran).toEqual(['second'])
  })

  test('closeThen on a closed overlay runs straight away', () => {
    const { overlay, ran, run } = setup()
    overlay.closeThen(run('next'))
    expect(ran).toEqual(['next'])
  })
})
